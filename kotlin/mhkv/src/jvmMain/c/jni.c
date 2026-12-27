// Implements `JniLibrary` with the functions of `mhkv.h`. `RawLibrary` says how the types of the
// header become types of the JVM.
//
// Every function here is the one of the header without its `mhkv_`, and does three things: it
// copies its arrays in, calls the header's function, and copies what that wrote back out. Arrays
// are copied, and not pinned with `GetPrimitiveArrayCritical`, because most of these functions
// can wait for a lock or call back into the JVM, which a critical section must not.

#include <jni.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "mhkv.h"

#pragma GCC diagnostic ignored "-Wunused-parameter"

#define HANDLE(type, address) ((type *)(uintptr_t)(address))

// Arrays

static void throw_out_of_memory(JNIEnv *env) {
  jclass error = (*env)->FindClass(env, "java/lang/OutOfMemoryError");
  if (error != NULL) (*env)->ThrowNew(env, error, "mhkv could not copy an array.");
}

// A copy of a `byte[]`, whose bytes are NULL when the array is.
typedef struct {
  char inline_bytes[256];
  char *bytes;
  size_t count;
} input;

static bool input_take(JNIEnv *env, input *input, jbyteArray array) {
  if (array == NULL) return true;
  jsize count = (*env)->GetArrayLength(env, array);
  char *bytes = input->inline_bytes;
  if ((size_t)count > sizeof input->inline_bytes) {
    bytes = malloc((size_t)count);
    if (bytes == NULL) {
      throw_out_of_memory(env);
      return false;
    }
  }
  (*env)->GetByteArrayRegion(env, array, 0, count, (jbyte *)bytes);
  input->bytes = bytes;
  input->count = (size_t)count;
  return true;
}

static void input_release(input *input) {
  if (input->bytes != input->inline_bytes) free(input->bytes);
}

// A buffer as large as a `byte[]`, for the library to write to. It is NULL when the array is.
typedef struct {
  char inline_bytes[1024];
  char *bytes;
  size_t capacity;
} output;

static bool output_take(JNIEnv *env, output *output, jbyteArray array) {
  if (array == NULL) return true;
  size_t capacity = (size_t)(*env)->GetArrayLength(env, array);
  char *bytes = output->inline_bytes;
  if (capacity > sizeof output->inline_bytes) {
    bytes = malloc(capacity);
    if (bytes == NULL) {
      throw_out_of_memory(env);
      return false;
    }
  }
  output->bytes = bytes;
  output->capacity = capacity;
  return true;
}

// Copies what the library wrote into `array`, if it wrote anything, which it does when all `size`
// bytes of the value fit, and its terminator if it has one.
static void output_copy(
  JNIEnv *env, const output *output, jbyteArray array, size_t size, bool is_terminated) {
  if (output->bytes == NULL || size + (is_terminated ? 1 : 0) > output->capacity) return;
  (*env)->SetByteArrayRegion(env, array, 0, (jsize)size, (const jbyte *)output->bytes);
}

static void output_release(output *output) {
  if (output->bytes != output->inline_bytes) free(output->bytes);
}

// Declares a copy of `array` that lasts for the rest of the function, or fails the function.
#define INPUT(name, array, failure) \
  __attribute__((cleanup(input_release))) input name; \
  name.bytes = NULL; \
  name.count = 0; \
  if (!input_take(env, &name, array)) failure

#define OUTPUT(name, array, failure) \
  __attribute__((cleanup(output_release))) output name; \
  name.bytes = NULL; \
  name.capacity = 0; \
  if (!output_take(env, &name, array)) failure

static void store_long(JNIEnv *env, jlongArray array, jlong value) {
  (*env)->SetLongArrayRegion(env, array, 0, 1, &value);
}

// Callbacks
//
// A callback's context is a global reference to the object that implements it, which the library
// releases once the callback can no longer be called.

static JavaVM *vm;
static pthread_key_t attachment;
static jmethodID run_locked;
static jmethodID receive_change;
static jmethodID receive_log_message;
static jmethodID receive_integrity_failure;

static void detach(void *env) {
  (void)env;
  (*vm)->DetachCurrentThread(vm);
}

// The environment of the calling thread. The library has threads of its own, such as the one that
// watches for external changes. Each of those is attached the first time it calls back, as a daemon
// so that it does not keep the JVM running, and detached when it ends.
static JNIEnv *callback_environment(void) {
  JNIEnv *env = NULL;
  if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) == JNI_OK) return env;
  JavaVMAttachArgs arguments = {JNI_VERSION_1_6, "mhkv", NULL};
  if ((*vm)->AttachCurrentThreadAsDaemon(vm, (void **)&env, &arguments) != JNI_OK) return NULL;
  pthread_setspecific(attachment, env);
  return env;
}

// Ends a call into the JVM. The binding catches what its callbacks throw, so an exception here is
// the JVM's own, such as running out of memory, and must not be left for the library to return to.
static void finish_callback(JNIEnv *env) {
  if ((*env)->ExceptionCheck(env)) {
    (*env)->ExceptionDescribe(env);
    (*env)->ExceptionClear(env);
  }
  (*env)->PopLocalFrame(env, NULL);
}

static jbyteArray copy_string(JNIEnv *env, const char *string) {
  jsize count = (jsize)strlen(string);
  jbyteArray copy = (*env)->NewByteArray(env, count);
  if (copy != NULL) (*env)->SetByteArrayRegion(env, copy, 0, count, (const jbyte *)string);
  return copy;
}

static void release_context(void *context) {
  JNIEnv *env = callback_environment();
  if (env != NULL) (*env)->DeleteGlobalRef(env, context);
}

static jbyteArray copy_packed_keys(JNIEnv *env, const mhkv_change_batch *batch) {
  size_t size = 0;
  for (size_t index = 0; index < batch->key_count; index++) size += strlen(batch->keys[index]) + 1;
  jbyteArray packed = (*env)->NewByteArray(env, (jsize)size);
  if (packed == NULL) return NULL;
  jsize end = 0;
  for (size_t index = 0; index < batch->key_count; index++) {
    // A key is copied with its terminator, which is what a packed list is.
    jsize count = (jsize)strlen(batch->keys[index]) + 1;
    (*env)->SetByteArrayRegion(env, packed, end, count, (const jbyte *)batch->keys[index]);
    end += count;
  }
  return packed;
}

static void forward_change(void *context, const mhkv_change_batch *batch) {
  JNIEnv *env = callback_environment();
  if (env == NULL || (*env)->PushLocalFrame(env, 4) != 0) return;
  jbyteArray keys = copy_packed_keys(env, batch);
  if (keys != NULL) {
    (*env)->CallVoidMethod(
      env, context, receive_change, (jlong)(uintptr_t)batch, (jint)batch->kind,
      (jint)batch->whole_store_reason, (jboolean)batch->is_external, keys);
  }
  finish_callback(env);
}

static void forward_log_message(
  void *context, mhkv_log_level level, const char *text, const char *file, const char *function,
  int32_t line) {
  JNIEnv *env = callback_environment();
  if (env == NULL || (*env)->PushLocalFrame(env, 6) != 0) return;
  jbyteArray text_copy = copy_string(env, text);
  jbyteArray file_copy = text_copy == NULL ? NULL : copy_string(env, file);
  jbyteArray function_copy = file_copy == NULL ? NULL : copy_string(env, function);
  if (function_copy != NULL) {
    (*env)->CallVoidMethod(
      env, context, receive_log_message, (jint)level, text_copy, file_copy, function_copy,
      (jint)line);
  }
  finish_callback(env);
}

static void forward_integrity_failure(
  void *context, const char *id, mhkv_integrity_failure_kind kind) {
  JNIEnv *env = callback_environment();
  if (env == NULL || (*env)->PushLocalFrame(env, 4) != 0) return;
  jbyteArray id_copy = copy_string(env, id);
  if (id_copy != NULL) {
    (*env)->CallVoidMethod(env, context, receive_integrity_failure, id_copy, (jint)kind);
  }
  finish_callback(env);
}

static void run_body(void *context, mhkv_store *store) {
  (void)store;
  JNIEnv *env = callback_environment();
  if (env == NULL || (*env)->PushLocalFrame(env, 4) != 0) return;
  (*env)->CallVoidMethod(env, context, run_locked);
  finish_callback(env);
}

// Version

static jint abi_version(JNIEnv *env, jobject self) {
  return (jint)mhkv_abi_version();
}

// Status

static jstring status_message(JNIEnv *env, jobject self, jint status) {
  return (*env)->NewStringUTF(env, mhkv_status_message(status));
}

// Expiry

static jlong expiry_never(JNIEnv *env, jobject self) {
  return (jlong)mhkv_expiry_never();
}

static jlong expiry_after(JNIEnv *env, jobject self, jdouble seconds) {
  return (jlong)mhkv_expiry_after(seconds);
}

static jlong expiry_at(JNIEnv *env, jobject self, jdouble seconds_since_1970) {
  return (jlong)mhkv_expiry_at(seconds_since_1970);
}

// External changes

static jlong external_changes_notifications_only(JNIEnv *env, jobject self) {
  return (jlong)mhkv_external_changes_notifications_only();
}

static jlong external_changes_polling(
  JNIEnv *env, jobject self, jdouble interval_seconds, jboolean notifications) {
  return (jlong)mhkv_external_changes_polling(interval_seconds, notifications);
}

static jlong external_changes_manual(JNIEnv *env, jobject self) {
  return (jlong)mhkv_external_changes_manual();
}

// Configuration

static jlong configuration_create(JNIEnv *env, jobject self, jbyteArray directory, jint mode) {
  INPUT(directory_input, directory, return 0);
  return (jlong)(uintptr_t)mhkv_configuration_create(directory_input.bytes, mode);
}

static jlong configuration_create_temporary(JNIEnv *env, jobject self) {
  return (jlong)(uintptr_t)mhkv_configuration_create_temporary();
}

static void configuration_destroy(JNIEnv *env, jobject self, jlong configuration) {
  mhkv_configuration_destroy(HANDLE(mhkv_configuration, configuration));
}

static void configuration_set_id(JNIEnv *env, jobject self, jlong configuration, jbyteArray id) {
  INPUT(id_input, id, return);
  mhkv_configuration_set_id(HANDLE(mhkv_configuration, configuration), id_input.bytes);
}

static void configuration_set_directory(
  JNIEnv *env, jobject self, jlong configuration, jbyteArray directory) {
  INPUT(directory_input, directory, return);
  mhkv_configuration_set_directory(
    HANDLE(mhkv_configuration, configuration), directory_input.bytes);
}

static void configuration_directory(
  JNIEnv *env, jobject self, jlong configuration, jbyteArray buffer, jlongArray out_length) {
  OUTPUT(output, buffer, return);
  size_t length = 0;
  mhkv_configuration_directory(
    HANDLE(mhkv_configuration, configuration), output.bytes, output.capacity, &length);
  output_copy(env, &output, buffer, length, true);
  store_long(env, out_length, (jlong)length);
}

static void configuration_set_mode(JNIEnv *env, jobject self, jlong configuration, jint mode) {
  mhkv_configuration_set_mode(HANDLE(mhkv_configuration, configuration), mode);
}

static void configuration_set_read_only(
  JNIEnv *env, jobject self, jlong configuration, jboolean read_only) {
  mhkv_configuration_set_read_only(HANDLE(mhkv_configuration, configuration), read_only);
}

static void configuration_set_encryption(
  JNIEnv *env, jobject self, jlong configuration, jint encryption, jbyteArray key) {
  INPUT(key_input, key, return);
  mhkv_configuration_set_encryption(
    HANDLE(mhkv_configuration, configuration), encryption, key_input.bytes, key_input.count);
}

static void configuration_set_expected_capacity(
  JNIEnv *env, jobject self, jlong configuration, jlong bytes) {
  mhkv_configuration_set_expected_capacity(
    HANDLE(mhkv_configuration, configuration), (size_t)bytes);
}

static void configuration_set_opportunistic_compaction(
  JNIEnv *env, jobject self, jlong configuration, jdouble idle_seconds) {
  mhkv_configuration_set_opportunistic_compaction(
    HANDLE(mhkv_configuration, configuration), idle_seconds);
}

static void configuration_set_recovery(
  JNIEnv *env, jobject self, jlong configuration, jint recovery) {
  mhkv_configuration_set_recovery(HANDLE(mhkv_configuration, configuration), recovery);
}

static void configuration_set_file_protection(
  JNIEnv *env, jobject self, jlong configuration, jint protection) {
  mhkv_configuration_set_file_protection(HANDLE(mhkv_configuration, configuration), protection);
}

static void configuration_set_compare_before_set(
  JNIEnv *env, jobject self, jlong configuration, jboolean enabled) {
  mhkv_configuration_set_compare_before_set(HANDLE(mhkv_configuration, configuration), enabled);
}

static void configuration_set_item_size_limit(
  JNIEnv *env, jobject self, jlong configuration, jlong bytes) {
  mhkv_configuration_set_item_size_limit(
    HANDLE(mhkv_configuration, configuration), (size_t)bytes);
}

static void configuration_set_default_expiry(
  JNIEnv *env, jobject self, jlong configuration, jlong expiry) {
  mhkv_configuration_set_default_expiry(
    HANDLE(mhkv_configuration, configuration), (mhkv_expiry)expiry);
}

static void configuration_set_external_changes(
  JNIEnv *env, jobject self, jlong configuration, jlong external_changes) {
  mhkv_configuration_set_external_changes(
    HANDLE(mhkv_configuration, configuration), (mhkv_external_changes)external_changes);
}

// Stores

static jint store_open(JNIEnv *env, jobject self, jlong configuration, jlongArray out_store) {
  mhkv_store *store = NULL;
  mhkv_status status = mhkv_store_open(HANDLE(mhkv_configuration, configuration), &store);
  if (status == MHKV_OK) store_long(env, out_store, (jlong)(uintptr_t)store);
  return status;
}

static void store_destroy(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_destroy(HANDLE(mhkv_store, store));
}

// Writes

static jboolean store_set_bool(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jboolean value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_bool(
    HANDLE(mhkv_store, store), key_input.bytes, value, (mhkv_expiry)expiry);
}

static jboolean store_set_int32(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jint value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_int32(
    HANDLE(mhkv_store, store), key_input.bytes, value, (mhkv_expiry)expiry);
}

static jboolean store_set_uint32(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jint value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_uint32(
    HANDLE(mhkv_store, store), key_input.bytes, (uint32_t)value, (mhkv_expiry)expiry);
}

static jboolean store_set_int64(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jlong value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_int64(
    HANDLE(mhkv_store, store), key_input.bytes, value, (mhkv_expiry)expiry);
}

static jboolean store_set_uint64(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jlong value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_uint64(
    HANDLE(mhkv_store, store), key_input.bytes, (uint64_t)value, (mhkv_expiry)expiry);
}

static jboolean store_set_float(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jfloat value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_float(
    HANDLE(mhkv_store, store), key_input.bytes, value, (mhkv_expiry)expiry);
}

static jboolean store_set_double(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jdouble value, jlong expiry) {
  INPUT(key_input, key, return 0);
  return mhkv_store_set_double(
    HANDLE(mhkv_store, store), key_input.bytes, value, (mhkv_expiry)expiry);
}

static jboolean store_set_string(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbyteArray value, jlong expiry) {
  INPUT(key_input, key, return 0);
  INPUT(value_input, value, return 0);
  return mhkv_store_set_string(
    HANDLE(mhkv_store, store), key_input.bytes, value_input.bytes, (mhkv_expiry)expiry);
}

static jboolean store_set_bytes(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbyteArray bytes, jlong expiry) {
  INPUT(key_input, key, return 0);
  INPUT(bytes_input, bytes, return 0);
  return mhkv_store_set_bytes(
    HANDLE(mhkv_store, store), key_input.bytes, bytes_input.bytes, bytes_input.count,
    (mhkv_expiry)expiry);
}

static jboolean store_set_strings(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbyteArray values, jlong expiry) {
  INPUT(key_input, key, return 0);
  INPUT(values_input, values, return 0);
  return mhkv_store_set_strings(
    HANDLE(mhkv_store, store), key_input.bytes, values_input.bytes, values_input.count,
    (mhkv_expiry)expiry);
}

// Reads

static jboolean store_get_bool(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbooleanArray out_value) {
  INPUT(key_input, key, return 0);
  bool value = false;
  bool found = mhkv_store_get_bool(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  (*env)->SetBooleanArrayRegion(env, out_value, 0, 1, &(jboolean){(jboolean)value});
  return JNI_TRUE;
}

static jboolean store_get_int32(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jintArray out_value) {
  INPUT(key_input, key, return 0);
  int32_t value = 0;
  bool found = mhkv_store_get_int32(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  (*env)->SetIntArrayRegion(env, out_value, 0, 1, &(jint){(jint)value});
  return JNI_TRUE;
}

static jboolean store_get_uint32(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jintArray out_value) {
  INPUT(key_input, key, return 0);
  uint32_t value = 0;
  bool found = mhkv_store_get_uint32(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  (*env)->SetIntArrayRegion(env, out_value, 0, 1, &(jint){(jint)value});
  return JNI_TRUE;
}

static jboolean store_get_int64(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jlongArray out_value) {
  INPUT(key_input, key, return 0);
  int64_t value = 0;
  bool found = mhkv_store_get_int64(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  store_long(env, out_value, (jlong)value);
  return JNI_TRUE;
}

static jboolean store_get_uint64(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jlongArray out_value) {
  INPUT(key_input, key, return 0);
  uint64_t value = 0;
  bool found = mhkv_store_get_uint64(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  store_long(env, out_value, (jlong)value);
  return JNI_TRUE;
}

static jboolean store_get_float(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jfloatArray out_value) {
  INPUT(key_input, key, return 0);
  float value = 0;
  bool found = mhkv_store_get_float(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  (*env)->SetFloatArrayRegion(env, out_value, 0, 1, &(jfloat){(jfloat)value});
  return JNI_TRUE;
}

static jboolean store_get_double(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jdoubleArray out_value) {
  INPUT(key_input, key, return 0);
  double value = 0;
  bool found = mhkv_store_get_double(HANDLE(mhkv_store, store), key_input.bytes, &value);
  if (!found) return JNI_FALSE;
  (*env)->SetDoubleArrayRegion(env, out_value, 0, 1, &(jdouble){(jdouble)value});
  return JNI_TRUE;
}

static jboolean store_value_size(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jlongArray out_size) {
  INPUT(key_input, key, return 0);
  size_t size = 0;
  bool found = mhkv_store_value_size(HANDLE(mhkv_store, store), key_input.bytes, &size);
  if (!found) return JNI_FALSE;
  store_long(env, out_size, (jlong)size);
  return JNI_TRUE;
}

static jboolean store_get_string(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbyteArray buffer,
  jlongArray out_length) {
  INPUT(key_input, key, return 0);
  OUTPUT(output, buffer, return 0);
  size_t length = 0;
  bool found = mhkv_store_get_string(
    HANDLE(mhkv_store, store), key_input.bytes, output.bytes, output.capacity, &length);
  if (!found) return JNI_FALSE;
  output_copy(env, &output, buffer, length, true);
  store_long(env, out_length, (jlong)length);
  return JNI_TRUE;
}

static jboolean store_get_bytes(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbyteArray buffer, jlongArray out_count) {
  INPUT(key_input, key, return 0);
  OUTPUT(output, buffer, return 0);
  size_t count = 0;
  bool found = mhkv_store_get_bytes(
    HANDLE(mhkv_store, store), key_input.bytes, output.bytes, output.capacity, &count);
  if (!found) return JNI_FALSE;
  output_copy(env, &output, buffer, count, false);
  store_long(env, out_count, (jlong)count);
  return JNI_TRUE;
}

static jboolean store_get_strings(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jbyteArray buffer, jlongArray out_size,
  jlongArray out_count) {
  INPUT(key_input, key, return 0);
  OUTPUT(output, buffer, return 0);
  size_t size = 0;
  size_t count = 0;
  bool found = mhkv_store_get_strings(
    HANDLE(mhkv_store, store), key_input.bytes, output.bytes, output.capacity, &size, &count);
  if (!found) return JNI_FALSE;
  output_copy(env, &output, buffer, size, false);
  store_long(env, out_size, (jlong)size);
  store_long(env, out_count, (jlong)count);
  return JNI_TRUE;
}

// Keys

static jboolean store_contains(JNIEnv *env, jobject self, jlong store, jbyteArray key) {
  INPUT(key_input, key, return 0);
  return mhkv_store_contains(HANDLE(mhkv_store, store), key_input.bytes);
}

static jlong store_count(JNIEnv *env, jobject self, jlong store) {
  return (jlong)mhkv_store_count(HANDLE(mhkv_store, store));
}

static void store_keys(
  JNIEnv *env, jobject self, jlong store, jbyteArray buffer, jlongArray out_size,
  jlongArray out_count) {
  OUTPUT(output, buffer, return);
  size_t size = 0;
  size_t count = 0;
  mhkv_store_keys(HANDLE(mhkv_store, store), output.bytes, output.capacity, &size, &count);
  output_copy(env, &output, buffer, size, false);
  store_long(env, out_size, (jlong)size);
  store_long(env, out_count, (jlong)count);
}

static void store_keys_under(
  JNIEnv *env, jobject self, jlong store, jbyteArray prefix, jbyteArray separator,
  jbyteArray buffer, jlongArray out_size, jlongArray out_count) {
  INPUT(prefix_input, prefix, return);
  INPUT(separator_input, separator, return);
  OUTPUT(output, buffer, return);
  size_t size = 0;
  size_t count = 0;
  mhkv_store_keys_under(
    HANDLE(mhkv_store, store), prefix_input.bytes, separator_input.bytes, output.bytes,
    output.capacity, &size, &count);
  output_copy(env, &output, buffer, size, false);
  store_long(env, out_size, (jlong)size);
  store_long(env, out_count, (jlong)count);
}

// Removal

static jboolean store_remove(JNIEnv *env, jobject self, jlong store, jbyteArray key) {
  INPUT(key_input, key, return 0);
  return mhkv_store_remove(HANDLE(mhkv_store, store), key_input.bytes);
}

static void store_remove_many(JNIEnv *env, jobject self, jlong store, jbyteArray keys) {
  INPUT(keys_input, keys, return);
  mhkv_store_remove_many(HANDLE(mhkv_store, store), keys_input.bytes, keys_input.count);
}

static void store_remove_under(
  JNIEnv *env, jobject self, jlong store, jbyteArray prefix, jbyteArray separator) {
  INPUT(prefix_input, prefix, return);
  INPUT(separator_input, separator, return);
  mhkv_store_remove_under(HANDLE(mhkv_store, store), prefix_input.bytes, separator_input.bytes);
}

static void store_remove_all(JNIEnv *env, jobject self, jlong store, jboolean keeping_capacity) {
  mhkv_store_remove_all(HANDLE(mhkv_store, store), keeping_capacity);
}

static jlong store_import_all(JNIEnv *env, jobject self, jlong store, jlong source) {
  return (jlong)mhkv_store_import_all(HANDLE(mhkv_store, store), HANDLE(mhkv_store, source));
}

// Exclusive access

static void store_with_exclusive_lock(JNIEnv *env, jobject self, jlong store, jobject body) {
  // The body runs before this returns, so the reference this was called with lasts for it.
  mhkv_store_with_exclusive_lock(HANDLE(mhkv_store, store), body, run_body);
}

static jboolean store_lock_exclusive(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_lock_exclusive(HANDLE(mhkv_store, store));
}

static jboolean store_unlock_exclusive(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_unlock_exclusive(HANDLE(mhkv_store, store));
}

// Changes

static jboolean change_batch_has_change_candidate(
  JNIEnv *env, jobject self, jlong batch, jbyteArray key) {
  INPUT(key_input, key, return 0);
  return mhkv_change_batch_has_change_candidate(
    HANDLE(const mhkv_change_batch, batch), key_input.bytes);
}

static jboolean change_batch_has_change_candidates_under(
  JNIEnv *env, jobject self, jlong batch, jbyteArray prefix, jbyteArray separator) {
  INPUT(prefix_input, prefix, return 0);
  INPUT(separator_input, separator, return 0);
  return mhkv_change_batch_has_change_candidates_under(
    HANDLE(const mhkv_change_batch, batch), prefix_input.bytes, separator_input.bytes);
}

static void subscription_cancel(JNIEnv *env, jobject self, jlong subscription) {
  mhkv_subscription_cancel(HANDLE(mhkv_subscription, subscription));
}

static jlong store_subscribe(JNIEnv *env, jobject self, jlong store, jobject on_change) {
  jobject context = (*env)->NewGlobalRef(env, on_change);
  return (jlong)(uintptr_t)mhkv_store_subscribe(
    HANDLE(mhkv_store, store), context, forward_change, release_context);
}

static jlong store_subscribe_key(
  JNIEnv *env, jobject self, jlong store, jbyteArray key, jobject on_change) {
  INPUT(key_input, key, return 0);
  jobject context = (*env)->NewGlobalRef(env, on_change);
  return (jlong)(uintptr_t)mhkv_store_subscribe_key(
    HANDLE(mhkv_store, store), key_input.bytes, context, forward_change, release_context);
}

static jlong store_subscribe_under(
  JNIEnv *env, jobject self, jlong store, jbyteArray prefix, jbyteArray separator,
  jobject on_change) {
  INPUT(prefix_input, prefix, return 0);
  INPUT(separator_input, separator, return 0);
  jobject context = (*env)->NewGlobalRef(env, on_change);
  return (jlong)(uintptr_t)mhkv_store_subscribe_under(
    HANDLE(mhkv_store, store), prefix_input.bytes, separator_input.bytes, context, forward_change,
    release_context);
}

static void store_check_for_external_changes(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_check_for_external_changes(HANDLE(mhkv_store, store));
}

// Suspension

static jboolean store_is_suspended(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_is_suspended(HANDLE(mhkv_store, store));
}

static void store_suspend(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_suspend(HANDLE(mhkv_store, store));
}

static void store_resume(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_resume(HANDLE(mhkv_store, store));
}

// Closing

static jboolean store_is_closed(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_is_closed(HANDLE(mhkv_store, store));
}

static void store_close(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_close(HANDLE(mhkv_store, store));
}

// Maintenance

static jlong store_byte_size(JNIEnv *env, jobject self, jlong store) {
  return (jlong)mhkv_store_byte_size(HANDLE(mhkv_store, store));
}

static jlong store_used_byte_size(JNIEnv *env, jobject self, jlong store) {
  return (jlong)mhkv_store_used_byte_size(HANDLE(mhkv_store, store));
}

static void store_trim(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_trim(HANDLE(mhkv_store, store));
}

static void store_release_memory(JNIEnv *env, jobject self, jlong store) {
  mhkv_store_release_memory(HANDLE(mhkv_store, store));
}

static jint store_sync(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_sync(HANDLE(mhkv_store, store));
}

static jboolean store_is_expiry_enabled(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_is_expiry_enabled(HANDLE(mhkv_store, store));
}

static jint store_disable_expiry(JNIEnv *env, jobject self, jlong store) {
  return mhkv_store_disable_expiry(HANDLE(mhkv_store, store));
}

static jint store_rekey(JNIEnv *env, jobject self, jlong store, jint encryption, jbyteArray key) {
  INPUT(key_input, key, return 0);
  return mhkv_store_rekey(
    HANDLE(mhkv_store, store), encryption, key_input.bytes, key_input.count);
}

static jint store_back_up(JNIEnv *env, jobject self, jlong store, jbyteArray backup) {
  INPUT(backup_input, backup, return 0);
  return mhkv_store_back_up(HANDLE(mhkv_store, store), backup_input.bytes);
}

static jint store_restore(
  JNIEnv *env, jobject self, jlong store, jbyteArray backup, jbooleanArray out_restored) {
  INPUT(backup_input, backup, return 0);
  bool restored = false;
  mhkv_status status = mhkv_store_restore(
    HANDLE(mhkv_store, store), backup_input.bytes, &restored);
  (*env)->SetBooleanArrayRegion(env, out_restored, 0, 1, &(jboolean){(jboolean)restored});
  return status;
}

// Directories

static jboolean directory_contains_store(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray id) {
  INPUT(directory_input, directory, return 0);
  INPUT(id_input, id, return 0);
  return mhkv_directory_contains_store(directory_input.bytes, id_input.bytes);
}

static jboolean directory_is_store_valid(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray id) {
  INPUT(directory_input, directory, return 0);
  INPUT(id_input, id, return 0);
  return mhkv_directory_is_store_valid(directory_input.bytes, id_input.bytes);
}

static jint directory_remove_store(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray id, jbooleanArray out_removed) {
  INPUT(directory_input, directory, return 0);
  INPUT(id_input, id, return 0);
  bool removed = false;
  mhkv_status status = mhkv_directory_remove_store(
    directory_input.bytes, id_input.bytes, &removed);
  (*env)->SetBooleanArrayRegion(env, out_removed, 0, 1, &(jboolean){(jboolean)removed});
  return status;
}

static jint directory_remove_all_stores(
  JNIEnv *env, jobject self, jbyteArray directory, jlongArray out_count) {
  INPUT(directory_input, directory, return 0);
  size_t count = 0;
  mhkv_status status = mhkv_directory_remove_all_stores(directory_input.bytes, &count);
  store_long(env, out_count, (jlong)count);
  return status;
}

static jint directory_back_up_store(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray id, jbyteArray backup,
  jbooleanArray out_backed_up) {
  INPUT(directory_input, directory, return 0);
  INPUT(id_input, id, return 0);
  INPUT(backup_input, backup, return 0);
  bool backed_up = false;
  mhkv_status status = mhkv_directory_back_up_store(
    directory_input.bytes, id_input.bytes, backup_input.bytes, &backed_up);
  (*env)->SetBooleanArrayRegion(env, out_backed_up, 0, 1, &(jboolean){(jboolean)backed_up});
  return status;
}

static jint directory_back_up_all_stores(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray backup, jlongArray out_count) {
  INPUT(directory_input, directory, return 0);
  INPUT(backup_input, backup, return 0);
  size_t count = 0;
  mhkv_status status = mhkv_directory_back_up_all_stores(
    directory_input.bytes, backup_input.bytes, &count);
  store_long(env, out_count, (jlong)count);
  return status;
}

static jint directory_restore_store(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray id, jbyteArray backup,
  jbooleanArray out_restored) {
  INPUT(directory_input, directory, return 0);
  INPUT(id_input, id, return 0);
  INPUT(backup_input, backup, return 0);
  bool restored = false;
  mhkv_status status = mhkv_directory_restore_store(
    directory_input.bytes, id_input.bytes, backup_input.bytes, &restored);
  (*env)->SetBooleanArrayRegion(env, out_restored, 0, 1, &(jboolean){(jboolean)restored});
  return status;
}

static jint directory_restore_all_stores(
  JNIEnv *env, jobject self, jbyteArray directory, jbyteArray backup, jlongArray out_count) {
  INPUT(directory_input, directory, return 0);
  INPUT(backup_input, backup, return 0);
  size_t count = 0;
  mhkv_status status = mhkv_directory_restore_all_stores(
    directory_input.bytes, backup_input.bytes, &count);
  store_long(env, out_count, (jlong)count);
  return status;
}

// Logging

static jint log_minimum_level(JNIEnv *env, jobject self) {
  return mhkv_log_minimum_level();
}

static void log_set_minimum_level(JNIEnv *env, jobject self, jint level) {
  mhkv_log_set_minimum_level(level);
}

static void log_set_handler(JNIEnv *env, jobject self, jobject handler) {
  if (handler == NULL) {
    mhkv_log_set_handler(NULL, NULL, NULL);
  } else {
    mhkv_log_set_handler((*env)->NewGlobalRef(env, handler), forward_log_message, release_context);
  }
}

// Integrity failures

static jlong subscribe_to_integrity_failures(JNIEnv *env, jobject self, jobject on_failure) {
  jobject context = (*env)->NewGlobalRef(env, on_failure);
  return (jlong)(uintptr_t)mhkv_subscribe_to_integrity_failures(
    context, forward_integrity_failure, release_context);
}

// Registration

#define RAW_PACKAGE "io/github/mhayes853/mhkv/raw/"
#define METHOD(name, descriptor) {"mhkv_" #name, descriptor, (void *)name}

// The JVM looks each name and descriptor up in the class, so one that does not match its
// declaration there fails the load, rather than the call.
static const JNINativeMethod methods[] = {
  METHOD(abi_version, "()I"),
  METHOD(status_message, "(I)Ljava/lang/String;"),
  METHOD(expiry_never, "()J"),
  METHOD(expiry_after, "(D)J"),
  METHOD(expiry_at, "(D)J"),
  METHOD(external_changes_notifications_only, "()J"),
  METHOD(external_changes_polling, "(DZ)J"),
  METHOD(external_changes_manual, "()J"),
  METHOD(configuration_create, "([BI)J"),
  METHOD(configuration_create_temporary, "()J"),
  METHOD(configuration_destroy, "(J)V"),
  METHOD(configuration_set_id, "(J[B)V"),
  METHOD(configuration_set_directory, "(J[B)V"),
  METHOD(configuration_directory, "(J[B[J)V"),
  METHOD(configuration_set_mode, "(JI)V"),
  METHOD(configuration_set_read_only, "(JZ)V"),
  METHOD(configuration_set_encryption, "(JI[B)V"),
  METHOD(configuration_set_expected_capacity, "(JJ)V"),
  METHOD(configuration_set_opportunistic_compaction, "(JD)V"),
  METHOD(configuration_set_recovery, "(JI)V"),
  METHOD(configuration_set_file_protection, "(JI)V"),
  METHOD(configuration_set_compare_before_set, "(JZ)V"),
  METHOD(configuration_set_item_size_limit, "(JJ)V"),
  METHOD(configuration_set_default_expiry, "(JJ)V"),
  METHOD(configuration_set_external_changes, "(JJ)V"),
  METHOD(store_open, "(J[J)I"),
  METHOD(store_destroy, "(J)V"),
  METHOD(store_set_bool, "(J[BZJ)Z"),
  METHOD(store_set_int32, "(J[BIJ)Z"),
  METHOD(store_set_uint32, "(J[BIJ)Z"),
  METHOD(store_set_int64, "(J[BJJ)Z"),
  METHOD(store_set_uint64, "(J[BJJ)Z"),
  METHOD(store_set_float, "(J[BFJ)Z"),
  METHOD(store_set_double, "(J[BDJ)Z"),
  METHOD(store_set_string, "(J[B[BJ)Z"),
  METHOD(store_set_bytes, "(J[B[BJ)Z"),
  METHOD(store_set_strings, "(J[B[BJ)Z"),
  METHOD(store_get_bool, "(J[B[Z)Z"),
  METHOD(store_get_int32, "(J[B[I)Z"),
  METHOD(store_get_uint32, "(J[B[I)Z"),
  METHOD(store_get_int64, "(J[B[J)Z"),
  METHOD(store_get_uint64, "(J[B[J)Z"),
  METHOD(store_get_float, "(J[B[F)Z"),
  METHOD(store_get_double, "(J[B[D)Z"),
  METHOD(store_value_size, "(J[B[J)Z"),
  METHOD(store_get_string, "(J[B[B[J)Z"),
  METHOD(store_get_bytes, "(J[B[B[J)Z"),
  METHOD(store_get_strings, "(J[B[B[J[J)Z"),
  METHOD(store_contains, "(J[B)Z"),
  METHOD(store_count, "(J)J"),
  METHOD(store_keys, "(J[B[J[J)V"),
  METHOD(store_keys_under, "(J[B[B[B[J[J)V"),
  METHOD(store_remove, "(J[B)Z"),
  METHOD(store_remove_many, "(J[B)V"),
  METHOD(store_remove_under, "(J[B[B)V"),
  METHOD(store_remove_all, "(JZ)V"),
  METHOD(store_import_all, "(JJ)J"),
  METHOD(store_with_exclusive_lock, "(JL" RAW_PACKAGE "LockedCallback;)V"),
  METHOD(store_lock_exclusive, "(J)Z"),
  METHOD(store_unlock_exclusive, "(J)Z"),
  METHOD(change_batch_has_change_candidate, "(J[B)Z"),
  METHOD(change_batch_has_change_candidates_under, "(J[B[B)Z"),
  METHOD(subscription_cancel, "(J)V"),
  METHOD(store_subscribe, "(JL" RAW_PACKAGE "ChangeCallback;)J"),
  METHOD(store_subscribe_key, "(J[BL" RAW_PACKAGE "ChangeCallback;)J"),
  METHOD(store_subscribe_under, "(J[B[BL" RAW_PACKAGE "ChangeCallback;)J"),
  METHOD(store_check_for_external_changes, "(J)V"),
  METHOD(store_is_suspended, "(J)Z"),
  METHOD(store_suspend, "(J)V"),
  METHOD(store_resume, "(J)V"),
  METHOD(store_is_closed, "(J)Z"),
  METHOD(store_close, "(J)V"),
  METHOD(store_byte_size, "(J)J"),
  METHOD(store_used_byte_size, "(J)J"),
  METHOD(store_trim, "(J)V"),
  METHOD(store_release_memory, "(J)V"),
  METHOD(store_sync, "(J)I"),
  METHOD(store_is_expiry_enabled, "(J)Z"),
  METHOD(store_disable_expiry, "(J)I"),
  METHOD(store_rekey, "(JI[B)I"),
  METHOD(store_back_up, "(J[B)I"),
  METHOD(store_restore, "(J[B[Z)I"),
  METHOD(directory_contains_store, "([B[B)Z"),
  METHOD(directory_is_store_valid, "([B[B)Z"),
  METHOD(directory_remove_store, "([B[B[Z)I"),
  METHOD(directory_remove_all_stores, "([B[J)I"),
  METHOD(directory_back_up_store, "([B[B[B[Z)I"),
  METHOD(directory_back_up_all_stores, "([B[B[J)I"),
  METHOD(directory_restore_store, "([B[B[B[Z)I"),
  METHOD(directory_restore_all_stores, "([B[B[J)I"),
  METHOD(log_minimum_level, "()I"),
  METHOD(log_set_minimum_level, "(I)V"),
  METHOD(log_set_handler, "(L" RAW_PACKAGE "LogCallback;)V"),
  METHOD(subscribe_to_integrity_failures, "(L" RAW_PACKAGE "IntegrityFailureCallback;)J"),
};

static jmethodID method_of(
  JNIEnv *env, const char *class_name, const char *name, const char *descriptor) {
  jclass class = (*env)->FindClass(env, class_name);
  return class == NULL ? NULL : (*env)->GetMethodID(env, class, name, descriptor);
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *loading_vm, void *reserved) {
  (void)reserved;
  vm = loading_vm;
  JNIEnv *env = NULL;
  if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return JNI_ERR;
  if (pthread_key_create(&attachment, detach) != 0) return JNI_ERR;

  run_locked = method_of(env, RAW_PACKAGE "LockedCallback", "run", "()V");
  if (run_locked == NULL) return JNI_ERR;
  receive_change = method_of(env, RAW_PACKAGE "ChangeCallback", "onChange", "(JIIZ[B)V");
  if (receive_change == NULL) return JNI_ERR;
  receive_log_message = method_of(env, RAW_PACKAGE "LogCallback", "onMessage", "(I[B[B[BI)V");
  if (receive_log_message == NULL) return JNI_ERR;
  receive_integrity_failure =
    method_of(env, RAW_PACKAGE "IntegrityFailureCallback", "onFailure", "([BI)V");
  if (receive_integrity_failure == NULL) return JNI_ERR;

  jclass library = (*env)->FindClass(env, RAW_PACKAGE "JniLibrary");
  if (library == NULL) return JNI_ERR;
  if ((*env)->RegisterNatives(env, library, methods, sizeof methods / sizeof methods[0]) != 0) {
    return JNI_ERR;
  }
  return JNI_VERSION_1_6;
}
