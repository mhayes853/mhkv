#define _POSIX_C_SOURCE 200809L
#include <dlfcn.h>
#include <node_api.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "mhkv.h"

static const napi_type_tag TAG_CONFIG = {0x73776d6d6b766366ULL, 0x0000000000000001ULL};
static const napi_type_tag TAG_STORE = {0x73776d6d6b767374ULL, 0x0000000000000002ULL};
static const napi_type_tag TAG_SUB = {0x73776d6d6b767362ULL, 0x0000000000000003ULL};

typedef struct MHKVApi {
  uint32_t (*abi_version)(void);
  const char *(*status_message)(mhkv_status);
  mhkv_expiry (*expiry_never)(void);
  mhkv_expiry (*expiry_after)(double);
  mhkv_expiry (*expiry_at)(double);

  mhkv_external_changes (*external_changes_notifications_only)(void);
  mhkv_external_changes (*external_changes_polling)(double, bool);
  mhkv_external_changes (*external_changes_manual)(void);

  mhkv_configuration *(*configuration_create)(const char *, mhkv_mode);
  mhkv_configuration *(*configuration_create_temporary)(void);
  void (*configuration_destroy)(mhkv_configuration *);
  void (*configuration_set_id)(mhkv_configuration *, const char *);
  void (*configuration_set_directory)(mhkv_configuration *, const char *);
  void (*configuration_directory)(const mhkv_configuration *, char *, size_t, size_t *);
  void (*configuration_set_mode)(mhkv_configuration *, mhkv_mode);
  void (*configuration_set_read_only)(mhkv_configuration *, bool);
  void (*configuration_set_encryption)(mhkv_configuration *, mhkv_encryption, const void *, size_t);
  void (*configuration_set_expected_capacity)(mhkv_configuration *, size_t);
  void (*configuration_set_opportunistic_compaction)(mhkv_configuration *, double);
  void (*configuration_set_recovery)(mhkv_configuration *, mhkv_recovery);
  void (*configuration_set_file_protection)(mhkv_configuration *, mhkv_file_protection);
  void (*configuration_set_compare_before_set)(mhkv_configuration *, bool);
  void (*configuration_set_item_size_limit)(mhkv_configuration *, size_t);
  void (*configuration_set_default_expiry)(mhkv_configuration *, mhkv_expiry);
  void (*configuration_set_external_changes)(mhkv_configuration *, mhkv_external_changes);
  void (*configuration_set_change_transport)(
    mhkv_configuration *, double, void *, mhkv_change_send, mhkv_context_release);

  mhkv_status (*store_open)(const mhkv_configuration *, mhkv_store **);
  void (*store_destroy)(mhkv_store *);

  bool (*store_set_bool)(mhkv_store *, const char *, bool, mhkv_expiry);
  bool (*store_set_int32)(mhkv_store *, const char *, int32_t, mhkv_expiry);
  bool (*store_set_uint32)(mhkv_store *, const char *, uint32_t, mhkv_expiry);
  bool (*store_set_int64)(mhkv_store *, const char *, int64_t, mhkv_expiry);
  bool (*store_set_uint64)(mhkv_store *, const char *, uint64_t, mhkv_expiry);
  bool (*store_set_float)(mhkv_store *, const char *, float, mhkv_expiry);
  bool (*store_set_double)(mhkv_store *, const char *, double, mhkv_expiry);
  bool (*store_set_string)(mhkv_store *, const char *, const char *, mhkv_expiry);
  bool (*store_set_bytes)(mhkv_store *, const char *, const void *, size_t, mhkv_expiry);
  bool (*store_set_strings)(mhkv_store *, const char *, const char *, size_t, mhkv_expiry);

  bool (*store_get_bool)(mhkv_store *, const char *, bool *);
  bool (*store_get_int32)(mhkv_store *, const char *, int32_t *);
  bool (*store_get_uint32)(mhkv_store *, const char *, uint32_t *);
  bool (*store_get_int64)(mhkv_store *, const char *, int64_t *);
  bool (*store_get_uint64)(mhkv_store *, const char *, uint64_t *);
  bool (*store_get_float)(mhkv_store *, const char *, float *);
  bool (*store_get_double)(mhkv_store *, const char *, double *);
  bool (*store_value_size)(mhkv_store *, const char *, size_t *);
  bool (*store_get_string)(mhkv_store *, const char *, char *, size_t, size_t *);
  bool (*store_get_bytes)(mhkv_store *, const char *, void *, size_t, size_t *);
  bool (*store_get_strings)(mhkv_store *, const char *, char *, size_t, size_t *, size_t *);

  bool (*store_contains)(mhkv_store *, const char *);
  size_t (*store_count)(mhkv_store *);
  void (*store_keys)(mhkv_store *, char *, size_t, size_t *, size_t *);
  void (*store_keys_under)(mhkv_store *, const char *, const char *, char *, size_t, size_t *, size_t *);

  bool (*store_remove)(mhkv_store *, const char *);
  void (*store_remove_many)(mhkv_store *, const char *, size_t);
  void (*store_remove_under)(mhkv_store *, const char *, const char *);
  void (*store_remove_all)(mhkv_store *, bool);
  size_t (*store_import_all)(mhkv_store *, mhkv_store *);

  void (*store_with_exclusive_lock)(mhkv_store *, void *, mhkv_locked_callback);
  bool (*store_lock_exclusive)(mhkv_store *);
  bool (*store_unlock_exclusive)(mhkv_store *);

  bool (*change_batch_has_change_candidate)(const mhkv_change_batch *, const char *);
  bool (*change_batch_has_change_candidates_under)(
    const mhkv_change_batch *, const char *, const char *);
  void (*subscription_cancel)(mhkv_subscription *);
  mhkv_subscription *(*store_subscribe)(
    mhkv_store *, void *, mhkv_change_callback, mhkv_context_release);
  mhkv_subscription *(*store_subscribe_key)(
    mhkv_store *, const char *, void *, mhkv_change_callback, mhkv_context_release);
  mhkv_subscription *(*store_subscribe_under)(
    mhkv_store *, const char *, const char *, void *, mhkv_change_callback,
    mhkv_context_release);
  void (*store_check_for_external_changes)(mhkv_store *);
  void (*store_receive_change_message)(mhkv_store *, const void *, size_t);

  bool (*store_is_suspended)(mhkv_store *);
  void (*store_suspend)(mhkv_store *);
  void (*store_resume)(mhkv_store *);
  bool (*store_is_closed)(mhkv_store *);
  void (*store_close)(mhkv_store *);

  size_t (*store_byte_size)(mhkv_store *);
  size_t (*store_used_byte_size)(mhkv_store *);
  void (*store_trim)(mhkv_store *);
  void (*store_release_memory)(mhkv_store *);
  mhkv_status (*store_sync)(mhkv_store *);
  bool (*store_is_expiry_enabled)(mhkv_store *);
  mhkv_status (*store_disable_expiry)(mhkv_store *);
  mhkv_status (*store_rekey)(mhkv_store *, mhkv_encryption, const void *, size_t);
  mhkv_status (*store_back_up)(mhkv_store *, const char *);
  mhkv_status (*store_restore)(mhkv_store *, const char *, bool *);

  bool (*directory_contains_store)(const char *, const char *);
  bool (*directory_is_store_valid)(const char *, const char *);
  mhkv_status (*directory_remove_store)(const char *, const char *, bool *);
  mhkv_status (*directory_remove_all_stores)(const char *, size_t *);
  mhkv_status (*directory_back_up_store)(const char *, const char *, const char *, bool *);
  mhkv_status (*directory_back_up_all_stores)(const char *, const char *, size_t *);
  mhkv_status (*directory_restore_store)(const char *, const char *, const char *, bool *);
  mhkv_status (*directory_restore_all_stores)(const char *, const char *, size_t *);

  mhkv_log_level (*log_minimum_level)(void);
  void (*log_set_minimum_level)(mhkv_log_level);
  void (*log_set_handler)(void *, mhkv_log_callback, mhkv_context_release);
  mhkv_subscription *(*subscribe_to_integrity_failures)(
    void *, mhkv_integrity_failure_callback, mhkv_context_release);
} MHKVApi;

typedef struct HandleBox { void *ptr; } HandleBox;
// It holds the subscription and not its box, which is freed once JavaScript drops the handle, while the
// subscription goes on until it is cancelled.
typedef struct SubNode { mhkv_subscription *sub; struct SubNode *prev, *next; } SubNode;

// A callback context counts as a reference to it, because a store that a worker leaves open goes on
// calling its change transport once the worker is gone.
typedef struct EnvApi {
  atomic_int refcount;
  // Held by other threads while they use a thread-safe function, which are gone once it is torn down.
  pthread_mutex_t lock;
  bool is_torn_down;
  MHKVApi api;
  napi_env env;
  pthread_t owner_thread;
  atomic_bool closing;
  SubNode *active_subs;
  bool owns_log_handler;
} EnvApi;

static void env_api_release_ref(EnvApi *ea) {
  if (atomic_fetch_sub(&ea->refcount, 1) != 1) return;
  pthread_mutex_destroy(&ea->lock);
  free(ea);
}

// MARK: - Basic N-API helpers

static napi_value throw_err(napi_env env, const char *msg) { napi_throw_error(env, NULL, msg); return NULL; }
static napi_value throw_type(napi_env env, const char *msg) { napi_throw_type_error(env, NULL, msg); return NULL; }
static napi_value get_undef(napi_env env) { napi_value v; napi_get_undefined(env, &v); return v; }
static napi_value make_bool(napi_env env, bool v) { napi_value o; napi_get_boolean(env, v, &o); return o; }
static napi_value make_i32(napi_env env, int32_t v) { napi_value o; napi_create_int32(env, v, &o); return o; }
static napi_value make_u32(napi_env env, uint32_t v) { napi_value o; napi_create_uint32(env, v, &o); return o; }
static napi_value make_f64(napi_env env, double v) { napi_value o; napi_create_double(env, v, &o); return o; }
static napi_value make_i64(napi_env env, int64_t v) { napi_value o; napi_create_bigint_int64(env, v, &o); return o; }
static napi_value make_u64(napi_env env, uint64_t v) { napi_value o; napi_create_bigint_uint64(env, v, &o); return o; }
static napi_value make_size(napi_env env, size_t v) { return make_f64(env, (double)v); }
static napi_value make_f32(napi_env env, float v) { return make_f64(env, (double)v); }

static napi_value make_status_obj(napi_env env, mhkv_status st, const char *field, napi_value val) {
  napi_value obj;
  napi_create_object(env, &obj);
  napi_set_named_property(env, obj, "status", make_i32(env, st));
  napi_set_named_property(env, obj, field, val);
  return obj;
}

static char *dup_str(napi_env env, napi_value val) {
  size_t len = 0;
  if (napi_get_value_string_utf8(env, val, NULL, 0, &len) != napi_ok) {
    throw_type(env, "Expected a string");
    return NULL;
  }
  char *buf = (char *)malloc(len + 1);
  if (!buf) { throw_err(env, "Out of memory"); return NULL; }
  size_t written = 0;
  if (napi_get_value_string_utf8(env, val, buf, len + 1, &written) != napi_ok) {
    free(buf);
    throw_type(env, "Expected a string");
    return NULL;
  }
  buf[written] = '\0';
  return buf;
}

static bool dup_nullable_str(napi_env env, napi_value val, char **out) {
  napi_valuetype t;
  if (napi_typeof(env, val, &t) != napi_ok) { throw_type(env, "Expected string or null"); return false; }
  if (t == napi_null || t == napi_undefined) { *out = NULL; return true; }
  *out = dup_str(env, val);
  return *out != NULL;
}

static bool arg_bool(napi_env env, napi_value v, bool *o) {
  if (napi_get_value_bool(env, v, o) != napi_ok) { throw_type(env, "Expected boolean"); return false; }
  return true;
}
static bool arg_i32(napi_env env, napi_value v, int32_t *o) {
  if (napi_get_value_int32(env, v, o) != napi_ok) { throw_type(env, "Expected int32"); return false; }
  return true;
}
static bool arg_u32(napi_env env, napi_value v, uint32_t *o) {
  if (napi_get_value_uint32(env, v, o) != napi_ok) { throw_type(env, "Expected uint32"); return false; }
  return true;
}
static bool arg_i64(napi_env env, napi_value v, int64_t *o) {
  bool lossless = false;
  if (napi_get_value_bigint_int64(env, v, o, &lossless) != napi_ok) { throw_type(env, "Expected bigint (int64)"); return false; }
  if (!lossless) { napi_throw_range_error(env, NULL, "bigint overflows int64"); return false; }
  return true;
}
static bool arg_u64(napi_env env, napi_value v, uint64_t *o) {
  bool lossless = false;
  if (napi_get_value_bigint_uint64(env, v, o, &lossless) != napi_ok) { throw_type(env, "Expected bigint (uint64)"); return false; }
  if (!lossless) { napi_throw_range_error(env, NULL, "bigint overflows uint64"); return false; }
  return true;
}
static bool arg_f64(napi_env env, napi_value v, double *o) {
  if (napi_get_value_double(env, v, o) != napi_ok) { throw_type(env, "Expected number"); return false; }
  return true;
}
static bool arg_f32(napi_env env, napi_value v, float *o) {
  double d = 0;
  if (!arg_f64(env, v, &d)) return false;
  *o = (float)d;
  return true;
}
static bool arg_size(napi_env env, napi_value v, size_t *o) {
  double d = 0;
  if (!arg_f64(env, v, &d) || d < 0) { throw_type(env, "Expected non-negative integer"); return false; }
  *o = (size_t)d;
  return true;
}

static bool arg_nullable_bytes(napi_env env, napi_value val, const void **out_data, size_t *out_len) {
  napi_valuetype t;
  if (napi_typeof(env, val, &t) != napi_ok) { throw_type(env, "Expected Uint8Array or null"); return false; }
  if (t == napi_null || t == napi_undefined) { *out_data = NULL; *out_len = 0; return true; }
  bool is_ta = false;
  napi_typedarray_type ta_type;
  size_t length = 0;
  void *data = NULL;
  if (napi_is_typedarray(env, val, &is_ta) == napi_ok && is_ta &&
      napi_get_typedarray_info(env, val, &ta_type, &length, &data, NULL, NULL) == napi_ok &&
      ta_type == napi_uint8_array) {
    *out_data = data;
    *out_len = length;
    return true;
  }
  throw_type(env, "Expected Uint8Array or null");
  return false;
}

static bool pack_strings(napi_env env, napi_value arr, char **out_buf, size_t *out_size) {
  bool is_arr = false;
  if (napi_is_array(env, arr, &is_arr) != napi_ok || !is_arr) {
    throw_type(env, "Expected an array of strings");
    return false;
  }
  uint32_t count = 0;
  napi_get_array_length(env, arr, &count);
  if (count == 0) { *out_buf = NULL; *out_size = 0; return true; }

  size_t total = 0;
  size_t *lens = (size_t *)malloc(sizeof(size_t) * count);
  if (!lens) { throw_err(env, "Out of memory"); return false; }
  for (uint32_t i = 0; i < count; i++) {
    napi_value item;
    napi_get_element(env, arr, i, &item);
    if (napi_get_value_string_utf8(env, item, NULL, 0, &lens[i]) != napi_ok) {
      free(lens);
      throw_type(env, "Expected an array of strings");
      return false;
    }
    total += lens[i] + 1;
  }

  char *buf = (char *)malloc(total);
  if (!buf) { free(lens); throw_err(env, "Out of memory"); return false; }
  size_t offset = 0;
  for (uint32_t i = 0; i < count; i++) {
    napi_value item;
    napi_get_element(env, arr, i, &item);
    size_t written = 0;
    napi_get_value_string_utf8(env, item, buf + offset, lens[i] + 1, &written);
    if (memchr(buf + offset, '\0', written) != NULL) {
      free(buf);
      free(lens);
      throw_type(env, "Packed string lists cannot contain U+0000");
      return false;
    }
    buf[offset + written] = '\0';
    offset += written + 1;
  }
  free(lens);
  *out_buf = buf;
  *out_size = offset;
  return true;
}

static napi_value unpack_strings(napi_env env, const char *buf, size_t size, size_t count) {
  napi_value arr;
  if (napi_create_array_with_length(env, count, &arr) != napi_ok) return NULL;
  size_t offset = 0;
  for (size_t i = 0; i < count && offset <= size; i++) {
    const char *start = buf + offset;
    const char *nul = (const char *)memchr(start, '\0', size - offset);
    size_t len = nul ? (size_t)(nul - start) : (size - offset);
    napi_value str;
    napi_create_string_utf8(env, start, len, &str);
    napi_set_element(env, arr, (uint32_t)i, str);
    offset += len + (nul ? 1 : 0);
  }
  return arr;
}

static napi_value make_u8_copy(napi_env env, const void *src, size_t len) {
  void *ab_data = NULL;
  napi_value ab, u8;
  if (napi_create_arraybuffer(env, len, &ab_data, &ab) != napi_ok) return NULL;
  if (len > 0 && src && ab_data) memcpy(ab_data, src, len);
  if (napi_create_typedarray(env, napi_uint8_array, len, ab, 0, &u8) != napi_ok) return NULL;
  return u8;
}

// MARK: - Variable-size read retry helpers (per mhkv.h "Buffers")

typedef bool (*ReadStringFn)(void *ctx, char *buf, size_t cap, size_t *out_len);
typedef bool (*ReadBytesFn)(void *ctx, void *buf, size_t cap, size_t *out_count);
typedef bool (*ReadListFn)(void *ctx, char *buf, size_t cap, size_t *out_size, size_t *out_count);

static napi_value read_string_retry(napi_env env, ReadStringFn fn, void *ctx) {
  char stack_buf[256];
  size_t needed = 0;
  if (!fn(ctx, stack_buf, sizeof(stack_buf), &needed)) return get_undef(env);
  if (needed < sizeof(stack_buf)) {
    napi_value out;
    napi_create_string_utf8(env, stack_buf, needed, &out);
    return out;
  }
  for (int i = 0; i < 16; i++) {
    size_t cap = needed + 1;
    char *heap = (char *)malloc(cap);
    if (!heap) return throw_err(env, "Out of memory");
    size_t actual = 0;
    bool found = fn(ctx, heap, cap, &actual);
    if (!found) { free(heap); return get_undef(env); }
    if (actual < cap) {
      napi_value out;
      napi_create_string_utf8(env, heap, actual, &out);
      free(heap);
      return out;
    }
    free(heap);
    needed = actual;
  }
  return throw_err(env, "String value kept growing across retries");
}

static napi_value read_bytes_retry(napi_env env, ReadBytesFn fn, void *ctx) {
  uint8_t stack_buf[256];
  size_t needed = 0;
  if (!fn(ctx, stack_buf, sizeof(stack_buf), &needed)) return get_undef(env);
  if (needed <= sizeof(stack_buf)) return make_u8_copy(env, stack_buf, needed);
  for (int i = 0; i < 16; i++) {
    size_t cap = needed;
    uint8_t *heap = (uint8_t *)malloc(cap ? cap : 1);
    if (!heap) return throw_err(env, "Out of memory");
    size_t actual = 0;
    bool found = fn(ctx, heap, cap, &actual);
    if (!found) { free(heap); return get_undef(env); }
    if (actual <= cap) {
      napi_value out = make_u8_copy(env, heap, actual);
      free(heap);
      return out;
    }
    free(heap);
    needed = actual;
  }
  return throw_err(env, "Byte value kept growing across retries");
}

static napi_value read_list_retry(napi_env env, ReadListFn fn, void *ctx) {
  char stack_buf[512];
  size_t needed = 0, count = 0;
  if (!fn(ctx, stack_buf, sizeof(stack_buf), &needed, &count)) return get_undef(env);
  if (needed <= sizeof(stack_buf)) return unpack_strings(env, stack_buf, needed, count);
  for (int i = 0; i < 16; i++) {
    size_t cap = needed;
    char *heap = (char *)malloc(cap ? cap : 1);
    if (!heap) return throw_err(env, "Out of memory");
    size_t actual_size = 0, actual_count = 0;
    bool found = fn(ctx, heap, cap, &actual_size, &actual_count);
    if (!found) { free(heap); return get_undef(env); }
    if (actual_size <= cap) {
      napi_value out = unpack_strings(env, heap, actual_size, actual_count);
      free(heap);
      return out;
    }
    free(heap);
    needed = actual_size;
  }
  return throw_err(env, "String list kept growing across retries");
}

// MARK: - Handle boxes & subscription tracking

static void box_finalize(napi_env env, void *data, void *hint) { (void)env; (void)hint; free(data); }

static napi_value wrap_handle(napi_env env, void *ptr, const napi_type_tag *tag) {
  HandleBox *box = (HandleBox *)malloc(sizeof(HandleBox));
  if (!box) return throw_err(env, "Out of memory");
  box->ptr = ptr;
  napi_value obj;
  if (napi_create_external(env, box, box_finalize, NULL, &obj) != napi_ok) { free(box); return NULL; }
  if (napi_type_tag_object(env, obj, tag) != napi_ok) return NULL;
  return obj;
}

static bool unwrap_handle(
  napi_env env, napi_value val, const napi_type_tag *tag, bool allow_null, HandleBox **out) {
  napi_valuetype t;
  if (napi_typeof(env, val, &t) != napi_ok) { throw_type(env, "Expected handle"); return false; }
  if (t == napi_null || t == napi_undefined) {
    if (allow_null) { *out = NULL; return true; }
    throw_type(env, "Expected non-null handle");
    return false;
  }
  bool ok = false;
  HandleBox *box = NULL;
  if (napi_check_object_type_tag(env, val, tag, &ok) != napi_ok || !ok ||
      napi_get_value_external(env, val, (void **)&box) != napi_ok || !box) {
    throw_type(env, "Invalid MHKV handle");
    return false;
  }
  if (!allow_null && !box->ptr) { throw_err(env, "Handle already destroyed"); return false; }
  *out = box;
  return true;
}

static napi_value wrap_tracked_sub(napi_env env, EnvApi *ea, mhkv_subscription *sub) {
  napi_value wrapped = wrap_handle(env, sub, &TAG_SUB);
  if (!wrapped) { ea->api.subscription_cancel(sub); return NULL; }
  SubNode *node = (SubNode *)malloc(sizeof(SubNode));
  if (node) {
    node->sub = sub;
    node->prev = NULL;
    node->next = ea->active_subs;
    if (ea->active_subs) ea->active_subs->prev = node;
    ea->active_subs = node;
  }
  return wrapped;
}

static void untrack_sub(EnvApi *ea, const mhkv_subscription *sub) {
  for (SubNode *n = ea->active_subs; n; n = n->next) {
    if (n->sub == sub) {
      if (n->prev) n->prev->next = n->next; else ea->active_subs = n->next;
      if (n->next) n->next->prev = n->prev;
      free(n);
      return;
    }
  }
}

// MARK: - Thread-safe callbacks

typedef enum CallbackKind { CB_CHANGE = 1, CB_LOG = 2, CB_INTEGRITY = 3, CB_MESSAGE = 4 } CallbackKind;

typedef struct CallbackContext {
  EnvApi *env_api;
  napi_threadsafe_function tsfn;
  napi_ref js_fn_ref;
  atomic_int refcount;
  CallbackKind kind;
} CallbackContext;

typedef struct ChangePayload {
  char **keys;
  size_t count;
  uint32_t kind;
  int32_t whole_store_reason;
  bool is_external;
} ChangePayload;
typedef struct LogPayload { int32_t level; char *text, *file, *fn; int32_t line; } LogPayload;
typedef struct IntegrityPayload { char *id; int32_t kind; } IntegrityPayload;
typedef struct MessagePayload { size_t size; uint8_t bytes[]; } MessagePayload;

static char *c_strdup(const char *s) {
  if (!s) return NULL;
  size_t n = strlen(s) + 1;
  char *copy = (char *)malloc(n);
  if (copy) memcpy(copy, s, n);
  return copy;
}

static void free_payload(CallbackKind kind, void *data) {
  if (!data) return;
  if (kind == CB_CHANGE) {
    ChangePayload *p = (ChangePayload *)data;
    for (size_t i = 0; i < p->count; i++) free(p->keys[i]);
    free(p->keys);
  } else if (kind == CB_LOG) {
    LogPayload *p = (LogPayload *)data;
    free(p->text); free(p->file); free(p->fn);
  } else if (kind == CB_INTEGRITY) {
    free(((IntegrityPayload *)data)->id);
  }
  free(data);
}

static void ctx_release_ref(CallbackContext *ctx) {
  if (atomic_fetch_sub(&ctx->refcount, 1) != 1) return;
  env_api_release_ref(ctx->env_api);
  free(ctx);
}

static void on_c_release(void *raw_ctx) {
  CallbackContext *ctx = (CallbackContext *)raw_ctx;
  if (!ctx) return;
  EnvApi *ea = ctx->env_api;
  pthread_mutex_lock(&ea->lock);
  if (ctx->tsfn && !ea->is_torn_down) napi_release_threadsafe_function(ctx->tsfn, napi_tsfn_release);
  pthread_mutex_unlock(&ea->lock);
  ctx_release_ref(ctx);
}

static void tsfn_finalize(napi_env env, void *data, void *hint) {
  (void)hint;
  CallbackContext *ctx = (CallbackContext *)data;
  if (!ctx) return;
  if (env && ctx->js_fn_ref) { napi_delete_reference(env, ctx->js_fn_ref); ctx->js_fn_ref = NULL; }
  ctx_release_ref(ctx);
}

static void invoke_js_cb(napi_env env, napi_value js_fn, CallbackKind kind, void *data) {
  napi_handle_scope scope;
  if (!env || !js_fn || napi_open_handle_scope(env, &scope) != napi_ok) {
    free_payload(kind, data);
    return;
  }
  napi_value undef = get_undef(env);
  napi_value argv[2];
  size_t argc = 1;

  if (kind == CB_CHANGE) {
    ChangePayload *p = (ChangePayload *)data;
    napi_value obj, arr;
    napi_create_object(env, &obj);
    napi_create_array_with_length(env, p->count, &arr);
    for (size_t i = 0; i < p->count; i++) {
      napi_value ks;
      napi_create_string_utf8(env, p->keys[i], NAPI_AUTO_LENGTH, &ks);
      napi_set_element(env, arr, (uint32_t)i, ks);
    }
    napi_set_named_property(env, obj, "kind", make_u32(env, p->kind));
    napi_set_named_property(env, obj, "wholeStoreReason", make_i32(env, p->whole_store_reason));
    napi_set_named_property(env, obj, "keys", arr);
    napi_set_named_property(env, obj, "isExternal", make_bool(env, p->is_external));
    argv[0] = obj;
  } else if (kind == CB_LOG) {
    LogPayload *p = (LogPayload *)data;
    napi_value obj, tv, fv, fnv;
    napi_create_object(env, &obj);
    napi_create_string_utf8(env, p->text ? p->text : "", NAPI_AUTO_LENGTH, &tv);
    napi_create_string_utf8(env, p->file ? p->file : "", NAPI_AUTO_LENGTH, &fv);
    napi_create_string_utf8(env, p->fn ? p->fn : "", NAPI_AUTO_LENGTH, &fnv);
    napi_set_named_property(env, obj, "level", make_i32(env, p->level));
    napi_set_named_property(env, obj, "text", tv);
    napi_set_named_property(env, obj, "file", fv);
    napi_set_named_property(env, obj, "functionName", fnv);
    napi_set_named_property(env, obj, "line", make_i32(env, p->line));
    argv[0] = obj;
  } else if (kind == CB_MESSAGE) {
    MessagePayload *p = (MessagePayload *)data;
    argv[0] = make_u8_copy(env, p->bytes, p->size);
  } else {
    IntegrityPayload *p = (IntegrityPayload *)data;
    napi_create_string_utf8(env, p->id ? p->id : "", NAPI_AUTO_LENGTH, &argv[0]);
    argv[1] = make_i32(env, p->kind);
    argc = 2;
  }
  free_payload(kind, data);

  if (napi_call_function(env, undef, js_fn, argc, argv, NULL) == napi_pending_exception) {
    napi_value ignored;
    napi_get_and_clear_last_exception(env, &ignored);
  }
  napi_close_handle_scope(env, scope);
}

static void tsfn_call_js(napi_env env, napi_value js_cb, void *context, void *data) {
  invoke_js_cb(env, js_cb, ((CallbackContext *)context)->kind, data);
}

static void dispatch_cb(CallbackContext *ctx, void *payload) {
  if (!ctx || !payload) return;
  EnvApi *ea = ctx->env_api;
  if (atomic_load(&ea->closing)) { free_payload(ctx->kind, payload); return; }
  if (pthread_equal(pthread_self(), ea->owner_thread)) {
    napi_handle_scope scope;
    napi_value fn = NULL;
    if (napi_open_handle_scope(ea->env, &scope) == napi_ok) {
      if (ctx->js_fn_ref && napi_get_reference_value(ea->env, ctx->js_fn_ref, &fn) == napi_ok && fn) {
        invoke_js_cb(ea->env, fn, ctx->kind, payload);
      } else {
        free_payload(ctx->kind, payload);
      }
      napi_close_handle_scope(ea->env, scope);
    } else {
      free_payload(ctx->kind, payload);
    }
  } else {
    pthread_mutex_lock(&ea->lock);
    bool sent = !ea->is_torn_down &&
      napi_call_threadsafe_function(ctx->tsfn, payload, napi_tsfn_blocking) == napi_ok;
    pthread_mutex_unlock(&ea->lock);
    if (!sent) free_payload(ctx->kind, payload);
  }
}

static void c_change_cb(void *raw_ctx, const mhkv_change_batch *batch) {
  CallbackContext *ctx = (CallbackContext *)raw_ctx;
  if (!ctx || !batch) return;
  ChangePayload *p = (ChangePayload *)calloc(1, sizeof(ChangePayload));
  if (!p) return;
  p->count = batch->key_count;
  p->kind = batch->kind;
  p->whole_store_reason = batch->whole_store_reason;
  p->is_external = batch->is_external;
  if (p->count > 0 && batch->keys) {
    p->keys = (char **)calloc(p->count, sizeof(char *));
    if (!p->keys) { free(p); return; }
    for (size_t i = 0; i < p->count; i++) p->keys[i] = c_strdup(batch->keys[i] ? batch->keys[i] : "");
  }
  dispatch_cb(ctx, p);
}

static void c_log_cb(
  void *raw_ctx, mhkv_log_level level, const char *text, const char *file,
  const char *fn_name, int32_t line) {
  CallbackContext *ctx = (CallbackContext *)raw_ctx;
  if (!ctx) return;
  LogPayload *p = (LogPayload *)malloc(sizeof(LogPayload));
  if (!p) return;
  *p = (LogPayload){level, c_strdup(text), c_strdup(file), c_strdup(fn_name), line};
  dispatch_cb(ctx, p);
}

static void c_integrity_cb(void *raw_ctx, const char *id, mhkv_integrity_failure_kind kind) {
  CallbackContext *ctx = (CallbackContext *)raw_ctx;
  if (!ctx) return;
  IntegrityPayload *p = (IntegrityPayload *)malloc(sizeof(IntegrityPayload));
  if (!p) return;
  *p = (IntegrityPayload){c_strdup(id), kind};
  dispatch_cb(ctx, p);
}

static void c_message_cb(void *raw_ctx, const void *message, size_t size) {
  CallbackContext *ctx = (CallbackContext *)raw_ctx;
  if (!ctx) return;
  MessagePayload *p = (MessagePayload *)malloc(sizeof(MessagePayload) + size);
  if (!p) return;
  p->size = size;
  memcpy(p->bytes, message, size);
  dispatch_cb(ctx, p);
}

static CallbackContext *make_cb_ctx(napi_env env, EnvApi *ea, napi_value js_fn, CallbackKind kind) {
  napi_valuetype t;
  if (napi_typeof(env, js_fn, &t) != napi_ok || t != napi_function) {
    throw_type(env, "Expected a callback function");
    return NULL;
  }
  CallbackContext *ctx = (CallbackContext *)calloc(1, sizeof(CallbackContext));
  if (!ctx) { throw_err(env, "Out of memory"); return NULL; }
  ctx->env_api = ea;
  ctx->kind = kind;
  atomic_init(&ctx->refcount, 2);
  napi_value name;
  napi_create_string_utf8(env, "mhkv.cb", NAPI_AUTO_LENGTH, &name);
  if (napi_create_reference(env, js_fn, 1, &ctx->js_fn_ref) != napi_ok ||
      napi_create_threadsafe_function(
        env, js_fn, NULL, name, 0, 1, ctx, tsfn_finalize, ctx, tsfn_call_js, &ctx->tsfn) != napi_ok) {
    if (ctx->js_fn_ref) napi_delete_reference(env, ctx->js_fn_ref);
    free(ctx);
    throw_err(env, "Failed to create callback context");
    return NULL;
  }
  napi_unref_threadsafe_function(env, ctx->tsfn);
  atomic_fetch_add(&ea->refcount, 1);
  return ctx;
}

// MARK: - Compact macros for repetitive N-API wrappers

#define GET_ARGS_0()                                                                               \
  EnvApi *ea = NULL; size_t argc = 0;                                                              \
  napi_get_cb_info(env, info, &argc, NULL, NULL, (void **)&ea)

#define GET_ARGS(N)                                                                                \
  EnvApi *ea = NULL; size_t argc = (N); napi_value args[(N)];                                      \
  napi_get_cb_info(env, info, &argc, args, NULL, (void **)&ea);                                    \
  if (argc < (N)) return throw_type(env, "Not enough arguments")

#define DEF_CFG_SETTER(name, ctype, arg_fn, api_field)                                             \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(2); HandleBox *b = NULL; ctype v = 0;                                                 \
    if (!unwrap_handle(env, args[0], &TAG_CONFIG, false, &b) || !arg_fn(env, args[1], &v))         \
      return NULL;                                                                                 \
    ea->api.api_field((mhkv_configuration *)b->ptr, v);                                       \
    return get_undef(env);                                                                         \
  }

#define DEF_CFG_STR_SETTER(name, api_field)                                                        \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(2); HandleBox *b = NULL;                                                              \
    if (!unwrap_handle(env, args[0], &TAG_CONFIG, false, &b)) return NULL;                         \
    char *s = dup_str(env, args[1]); if (!s) return NULL;                                          \
    ea->api.api_field((mhkv_configuration *)b->ptr, s);                                       \
    free(s); return get_undef(env);                                                                \
  }

#define DEF_STORE_SET(name, ctype, arg_fn, api_field)                                              \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(4); HandleBox *b = NULL; ctype val = 0; uint64_t exp = 0;                             \
    if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;                          \
    char *key = dup_str(env, args[1]); if (!key) return NULL;                                      \
    if (!arg_fn(env, args[2], &val) || !arg_u64(env, args[3], &exp)) { free(key); return NULL; }   \
    bool ok = ea->api.api_field((mhkv_store *)b->ptr, key, val, exp);                         \
    free(key); return make_bool(env, ok);                                                          \
  }

#define DEF_STORE_GET(name, ctype, make_fn, api_field)                                             \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(2); HandleBox *b = NULL;                                                              \
    if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;                          \
    char *key = dup_str(env, args[1]); if (!key) return NULL;                                      \
    ctype val = 0;                                                                                 \
    bool found = ea->api.api_field((mhkv_store *)b->ptr, key, &val);                          \
    free(key); return found ? make_fn(env, val) : get_undef(env);                                  \
  }

#define DEF_STORE_VOID(name, api_field)                                                            \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(1); HandleBox *b = NULL;                                                              \
    if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;                          \
    ea->api.api_field((mhkv_store *)b->ptr);                                                  \
    return get_undef(env);                                                                         \
  }

#define DEF_STORE_RET(name, make_fn, api_field)                                                    \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(1); HandleBox *b = NULL;                                                              \
    if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;                          \
    return make_fn(env, ea->api.api_field((mhkv_store *)b->ptr));                             \
  }

#define DEF_DIR_BOOL_QUERY(name, api_field)                                                        \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(2);                                                                                   \
    char *dir = dup_str(env, args[0]); if (!dir) return NULL;                                      \
    char *id = dup_str(env, args[1]); if (!id) { free(dir); return NULL; }                         \
    bool ok = ea->api.api_field(dir, id);                                                          \
    free(dir); free(id); return make_bool(env, ok);                                                \
  }

#define DEF_DIR_BACKUP_OP(name, field_name, api_field)                                             \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(3);                                                                                   \
    char *dir = dup_str(env, args[0]); if (!dir) return NULL;                                      \
    char *id = dup_str(env, args[1]); if (!id) { free(dir); return NULL; }                         \
    char *bak = dup_str(env, args[2]); if (!bak) { free(dir); free(id); return NULL; }             \
    bool flag = false;                                                                             \
    mhkv_status st = ea->api.api_field(dir, id, bak, &flag);                                  \
    free(dir); free(id); free(bak);                                                                \
    return make_status_obj(env, st, field_name, make_bool(env, flag));                             \
  }

#define DEF_DIR_BACKUP_ALL_OP(name, api_field)                                                     \
  static napi_value fn_##name(napi_env env, napi_callback_info info) {                             \
    GET_ARGS(2);                                                                                   \
    char *dir = dup_str(env, args[0]); if (!dir) return NULL;                                      \
    char *bak = dup_str(env, args[1]); if (!bak) { free(dir); return NULL; }                       \
    size_t count = 0;                                                                              \
    mhkv_status st = ea->api.api_field(dir, bak, &count);                                     \
    free(dir); free(bak);                                                                          \
    return make_status_obj(env, st, "count", make_size(env, count));                               \
  }

// MARK: - N-API function implementations

static napi_value fn_abi_version(napi_env env, napi_callback_info info) {
  GET_ARGS_0(); return make_u32(env, ea->api.abi_version());
}
static napi_value fn_status_message(napi_env env, napi_callback_info info) {
  GET_ARGS(1); int32_t st = 0; if (!arg_i32(env, args[0], &st)) return NULL;
  const char *msg = ea->api.status_message(st);
  napi_value out; napi_create_string_utf8(env, msg ? msg : "", NAPI_AUTO_LENGTH, &out); return out;
}
static napi_value fn_expiry_never(napi_env env, napi_callback_info info) {
  GET_ARGS_0(); return make_u64(env, ea->api.expiry_never());
}
static napi_value fn_expiry_after(napi_env env, napi_callback_info info) {
  GET_ARGS(1); double s = 0; if (!arg_f64(env, args[0], &s)) return NULL;
  return make_u64(env, ea->api.expiry_after(s));
}
static napi_value fn_expiry_at(napi_env env, napi_callback_info info) {
  GET_ARGS(1); double s = 0; if (!arg_f64(env, args[0], &s)) return NULL;
  return make_u64(env, ea->api.expiry_at(s));
}

// External changes
static napi_value fn_external_changes_notifications_only(napi_env env, napi_callback_info info) {
  GET_ARGS_0(); return make_u64(env, ea->api.external_changes_notifications_only());
}
static napi_value fn_external_changes_polling(napi_env env, napi_callback_info info) {
  GET_ARGS(2); double s = 0; bool notifications = false;
  if (!arg_f64(env, args[0], &s) || !arg_bool(env, args[1], &notifications)) return NULL;
  return make_u64(env, ea->api.external_changes_polling(s, notifications));
}
static napi_value fn_external_changes_manual(napi_env env, napi_callback_info info) {
  GET_ARGS_0(); return make_u64(env, ea->api.external_changes_manual());
}

// Configuration
static napi_value fn_config_create(napi_env env, napi_callback_info info) {
  GET_ARGS(2); char *dir = dup_str(env, args[0]); if (!dir) return NULL;
  int32_t mode = 0; if (!arg_i32(env, args[1], &mode)) { free(dir); return NULL; }
  mhkv_configuration *cfg = ea->api.configuration_create(dir, mode);
  free(dir); return wrap_handle(env, cfg, &TAG_CONFIG);
}
static napi_value fn_config_create_temporary(napi_env env, napi_callback_info info) {
  GET_ARGS_0(); return wrap_handle(env, ea->api.configuration_create_temporary(), &TAG_CONFIG);
}
static napi_value fn_config_destroy(napi_env env, napi_callback_info info) {
  GET_ARGS(1); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_CONFIG, true, &b)) return NULL;
  if (b && b->ptr) { ea->api.configuration_destroy((mhkv_configuration *)b->ptr); b->ptr = NULL; }
  return get_undef(env);
}

typedef struct CfgDirCtx { EnvApi *ea; const mhkv_configuration *cfg; } CfgDirCtx;
static bool read_cfg_dir_cb(void *raw, char *buf, size_t cap, size_t *out_len) {
  CfgDirCtx *c = (CfgDirCtx *)raw;
  c->ea->api.configuration_directory(c->cfg, buf, cap, out_len);
  return true;
}
static napi_value fn_config_directory(napi_env env, napi_callback_info info) {
  GET_ARGS(1); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_CONFIG, false, &b)) return NULL;
  CfgDirCtx ctx = {ea, (const mhkv_configuration *)b->ptr};
  return read_string_retry(env, read_cfg_dir_cb, &ctx);
}

DEF_CFG_STR_SETTER(config_set_id, configuration_set_id)
DEF_CFG_STR_SETTER(config_set_directory, configuration_set_directory)
DEF_CFG_SETTER(config_set_mode, int32_t, arg_i32, configuration_set_mode)
DEF_CFG_SETTER(config_set_read_only, bool, arg_bool, configuration_set_read_only)
DEF_CFG_SETTER(config_set_expected_capacity, size_t, arg_size, configuration_set_expected_capacity)
DEF_CFG_SETTER(config_set_opportunistic_compaction, double, arg_f64, configuration_set_opportunistic_compaction)
DEF_CFG_SETTER(config_set_recovery, int32_t, arg_i32, configuration_set_recovery)
DEF_CFG_SETTER(config_set_file_protection, int32_t, arg_i32, configuration_set_file_protection)
DEF_CFG_SETTER(config_set_compare_before_set, bool, arg_bool, configuration_set_compare_before_set)
DEF_CFG_SETTER(config_set_item_size_limit, size_t, arg_size, configuration_set_item_size_limit)
DEF_CFG_SETTER(config_set_default_expiry, uint64_t, arg_u64, configuration_set_default_expiry)
DEF_CFG_SETTER(config_set_external_changes, uint64_t, arg_u64, configuration_set_external_changes)

static napi_value fn_config_set_change_transport(napi_env env, napi_callback_info info) {
  GET_ARGS(3); HandleBox *b = NULL; double interval = 0;
  if (!unwrap_handle(env, args[0], &TAG_CONFIG, false, &b) || !arg_f64(env, args[1], &interval)) return NULL;
  CallbackContext *ctx = make_cb_ctx(env, ea, args[2], CB_MESSAGE);
  if (!ctx) return NULL;
  ea->api.configuration_set_change_transport(
    (mhkv_configuration *)b->ptr, interval, ctx, c_message_cb, on_c_release);
  return get_undef(env);
}

static napi_value fn_config_set_encryption(napi_env env, napi_callback_info info) {
  GET_ARGS(3); HandleBox *b = NULL; int32_t enc = 0; const void *key = NULL; size_t key_len = 0;
  if (!unwrap_handle(env, args[0], &TAG_CONFIG, false, &b) || !arg_i32(env, args[1], &enc) ||
      !arg_nullable_bytes(env, args[2], &key, &key_len)) return NULL;
  ea->api.configuration_set_encryption((mhkv_configuration *)b->ptr, enc, key, key_len);
  return get_undef(env);
}

// Store open / destroy
static napi_value fn_store_open(napi_env env, napi_callback_info info) {
  GET_ARGS(1); HandleBox *cfg = NULL;
  if (!unwrap_handle(env, args[0], &TAG_CONFIG, false, &cfg)) return NULL;
  mhkv_store *store = NULL;
  mhkv_status st = ea->api.store_open((const mhkv_configuration *)cfg->ptr, &store);
  napi_value store_v = NULL;
  if (st == MHKV_OK && store) {
    store_v = wrap_handle(env, store, &TAG_STORE);
    if (!store_v) { ea->api.store_destroy(store); return NULL; }
  } else {
    napi_get_null(env, &store_v);
  }
  return make_status_obj(env, st, "store", store_v);
}

static napi_value fn_store_destroy(napi_env env, napi_callback_info info) {
  GET_ARGS(1); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, true, &b)) return NULL;
  if (b && b->ptr) { ea->api.store_destroy((mhkv_store *)b->ptr); b->ptr = NULL; }
  return get_undef(env);
}

// Writes
DEF_STORE_SET(store_set_bool, bool, arg_bool, store_set_bool)
DEF_STORE_SET(store_set_int32, int32_t, arg_i32, store_set_int32)
DEF_STORE_SET(store_set_uint32, uint32_t, arg_u32, store_set_uint32)
DEF_STORE_SET(store_set_int64, int64_t, arg_i64, store_set_int64)
DEF_STORE_SET(store_set_uint64, uint64_t, arg_u64, store_set_uint64)
DEF_STORE_SET(store_set_float, float, arg_f32, store_set_float)
DEF_STORE_SET(store_set_double, double, arg_f64, store_set_double)

static napi_value fn_store_set_string(napi_env env, napi_callback_info info) {
  GET_ARGS(4); HandleBox *b = NULL; uint64_t exp = 0;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  char *val = dup_str(env, args[2]); if (!val) { free(key); return NULL; }
  if (!arg_u64(env, args[3], &exp)) { free(key); free(val); return NULL; }
  bool ok = ea->api.store_set_string((mhkv_store *)b->ptr, key, val, exp);
  free(key); free(val); return make_bool(env, ok);
}
static napi_value fn_store_set_bytes(napi_env env, napi_callback_info info) {
  GET_ARGS(4); HandleBox *b = NULL; const void *bytes = NULL; size_t len = 0; uint64_t exp = 0;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  if (!arg_nullable_bytes(env, args[2], &bytes, &len) || !arg_u64(env, args[3], &exp)) {
    free(key); return NULL;
  }
  bool ok = ea->api.store_set_bytes((mhkv_store *)b->ptr, key, bytes, len, exp);
  free(key); return make_bool(env, ok);
}
static napi_value fn_store_set_strings(napi_env env, napi_callback_info info) {
  GET_ARGS(4); HandleBox *b = NULL; char *packed = NULL; size_t size = 0; uint64_t exp = 0;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  if (!pack_strings(env, args[2], &packed, &size) || !arg_u64(env, args[3], &exp)) {
    free(key); free(packed); return NULL;
  }
  bool ok = ea->api.store_set_strings((mhkv_store *)b->ptr, key, packed, size, exp);
  free(key); free(packed); return make_bool(env, ok);
}

// Reads
DEF_STORE_GET(store_get_bool, bool, make_bool, store_get_bool)
DEF_STORE_GET(store_get_int32, int32_t, make_i32, store_get_int32)
DEF_STORE_GET(store_get_uint32, uint32_t, make_u32, store_get_uint32)
DEF_STORE_GET(store_get_int64, int64_t, make_i64, store_get_int64)
DEF_STORE_GET(store_get_uint64, uint64_t, make_u64, store_get_uint64)
DEF_STORE_GET(store_get_float, float, make_f32, store_get_float)
DEF_STORE_GET(store_get_double, double, make_f64, store_get_double)
DEF_STORE_GET(store_value_size, size_t, make_size, store_value_size)

typedef struct StoreKeyCtx { EnvApi *ea; mhkv_store *store; const char *key; const char *sep; } StoreKeyCtx;

static bool read_str_cb(void *r, char *b, size_t c, size_t *n) {
  StoreKeyCtx *x = (StoreKeyCtx *)r; return x->ea->api.store_get_string(x->store, x->key, b, c, n);
}
static bool read_bytes_cb(void *r, void *b, size_t c, size_t *n) {
  StoreKeyCtx *x = (StoreKeyCtx *)r; return x->ea->api.store_get_bytes(x->store, x->key, b, c, n);
}
static bool read_strings_cb(void *r, char *b, size_t c, size_t *s, size_t *n) {
  StoreKeyCtx *x = (StoreKeyCtx *)r; return x->ea->api.store_get_strings(x->store, x->key, b, c, s, n);
}
static bool read_keys_cb(void *r, char *b, size_t c, size_t *s, size_t *n) {
  StoreKeyCtx *x = (StoreKeyCtx *)r; x->ea->api.store_keys(x->store, b, c, s, n); return true;
}
static bool read_keys_under_cb(void *r, char *b, size_t c, size_t *s, size_t *n) {
  StoreKeyCtx *x = (StoreKeyCtx *)r; x->ea->api.store_keys_under(x->store, x->key, x->sep, b, c, s, n); return true;
}

static napi_value fn_store_get_string(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  StoreKeyCtx ctx = {ea, (mhkv_store *)b->ptr, key, NULL};
  napi_value out = read_string_retry(env, read_str_cb, &ctx);
  free(key); return out;
}
static napi_value fn_store_get_bytes(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  StoreKeyCtx ctx = {ea, (mhkv_store *)b->ptr, key, NULL};
  napi_value out = read_bytes_retry(env, read_bytes_cb, &ctx);
  free(key); return out;
}
static napi_value fn_store_get_strings(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  StoreKeyCtx ctx = {ea, (mhkv_store *)b->ptr, key, NULL};
  napi_value out = read_list_retry(env, read_strings_cb, &ctx);
  free(key); return out;
}

// Keys & removal
static napi_value fn_store_contains(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  bool ok = ea->api.store_contains((mhkv_store *)b->ptr, key);
  free(key); return make_bool(env, ok);
}
DEF_STORE_RET(store_count, make_size, store_count)
static napi_value fn_store_keys(napi_env env, napi_callback_info info) {
  GET_ARGS(1); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  StoreKeyCtx ctx = {ea, (mhkv_store *)b->ptr, NULL, NULL};
  return read_list_retry(env, read_keys_cb, &ctx);
}
static napi_value fn_store_keys_under(napi_env env, napi_callback_info info) {
  GET_ARGS(3); HandleBox *b = NULL; char *sep = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *prefix = dup_str(env, args[1]); if (!prefix) return NULL;
  if (!dup_nullable_str(env, args[2], &sep)) { free(prefix); return NULL; }
  StoreKeyCtx ctx = {ea, (mhkv_store *)b->ptr, prefix, sep};
  napi_value out = read_list_retry(env, read_keys_under_cb, &ctx);
  free(prefix); free(sep); return out;
}
static napi_value fn_store_remove(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  bool ok = ea->api.store_remove((mhkv_store *)b->ptr, key);
  free(key); return make_bool(env, ok);
}
static napi_value fn_store_remove_many(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL; char *packed = NULL; size_t size = 0;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b) || !pack_strings(env, args[1], &packed, &size))
    return NULL;
  ea->api.store_remove_many((mhkv_store *)b->ptr, packed, size);
  free(packed); return get_undef(env);
}
static napi_value fn_store_remove_under(napi_env env, napi_callback_info info) {
  GET_ARGS(3); HandleBox *b = NULL; char *sep = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *prefix = dup_str(env, args[1]); if (!prefix) return NULL;
  if (!dup_nullable_str(env, args[2], &sep)) { free(prefix); return NULL; }
  ea->api.store_remove_under((mhkv_store *)b->ptr, prefix, sep);
  free(prefix); free(sep); return get_undef(env);
}
static napi_value fn_store_remove_all(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL; bool keep = false;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b) || !arg_bool(env, args[1], &keep)) return NULL;
  ea->api.store_remove_all((mhkv_store *)b->ptr, keep);
  return get_undef(env);
}
static napi_value fn_store_import_all(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *dst = NULL, *src = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &dst) ||
      !unwrap_handle(env, args[1], &TAG_STORE, false, &src)) return NULL;
  return make_size(env, ea->api.store_import_all((mhkv_store *)dst->ptr, (mhkv_store *)src->ptr));
}

// Exclusive lock
typedef struct LockState { napi_env env; napi_value js_store, js_body; napi_ref exc_ref; bool has_exc; } LockState;
static void c_lock_cb(void *ctx, mhkv_store *store) {
  (void)store;
  LockState *st = (LockState *)ctx;
  napi_handle_scope scope;
  if (napi_open_handle_scope(st->env, &scope) != napi_ok) return;
  napi_value argv[1] = {st->js_store};
  if (napi_call_function(st->env, get_undef(st->env), st->js_body, 1, argv, NULL) == napi_pending_exception) {
    napi_value exc;
    if (napi_get_and_clear_last_exception(st->env, &exc) == napi_ok) {
      napi_create_reference(st->env, exc, 1, &st->exc_ref);
      st->has_exc = true;
    }
  }
  napi_close_handle_scope(st->env, scope);
}
static napi_value fn_store_with_exclusive_lock(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL; napi_valuetype t;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  if (napi_typeof(env, args[1], &t) != napi_ok || t != napi_function) return throw_type(env, "Expected function");
  LockState st = {env, args[0], args[1], NULL, false};
  ea->api.store_with_exclusive_lock((mhkv_store *)b->ptr, &st, c_lock_cb);
  if (st.has_exc && st.exc_ref) {
    napi_value exc;
    napi_get_reference_value(env, st.exc_ref, &exc);
    napi_delete_reference(env, st.exc_ref);
    napi_throw(env, exc);
    return NULL;
  }
  return get_undef(env);
}
DEF_STORE_RET(store_lock_exclusive, make_bool, store_lock_exclusive)
DEF_STORE_RET(store_unlock_exclusive, make_bool, store_unlock_exclusive)

// Subscriptions & changes
// A C change batch rebuilt from its JS object, for as long as one candidate check runs.
typedef struct BatchArg { mhkv_change_batch batch; const char **keys; char *packed; } BatchArg;

static void free_batch_arg(BatchArg *b) { free(b->keys); free(b->packed); }

static bool arg_change_batch(napi_env env, napi_value obj, BatchArg *out) {
  *out = (BatchArg){0};
  napi_value kind, reason, external, keys;
  if (napi_get_named_property(env, obj, "kind", &kind) != napi_ok ||
      napi_get_named_property(env, obj, "wholeStoreReason", &reason) != napi_ok ||
      napi_get_named_property(env, obj, "isExternal", &external) != napi_ok ||
      napi_get_named_property(env, obj, "keys", &keys) != napi_ok) {
    throw_type(env, "Expected a change batch");
    return false;
  }
  size_t size = 0;
  if (!arg_u32(env, kind, &out->batch.kind) ||
      !arg_i32(env, reason, &out->batch.whole_store_reason) ||
      !arg_bool(env, external, &out->batch.is_external) ||
      !pack_strings(env, keys, &out->packed, &size)) return false;
  uint32_t count = 0;
  napi_get_array_length(env, keys, &count);
  if (count == 0) return true;
  out->keys = (const char **)calloc(count, sizeof(char *));
  if (!out->keys) { free_batch_arg(out); throw_err(env, "Out of memory"); return false; }
  const char *key = out->packed;
  for (uint32_t i = 0; i < count; i++, key += strlen(key) + 1) out->keys[i] = key;
  out->batch.keys = out->keys;
  out->batch.key_count = count;
  return true;
}

static napi_value fn_change_batch_has_change_candidate(napi_env env, napi_callback_info info) {
  GET_ARGS(2); BatchArg b;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  if (!arg_change_batch(env, args[0], &b)) { free(key); return NULL; }
  bool found = ea->api.change_batch_has_change_candidate(&b.batch, key);
  free_batch_arg(&b); free(key); return make_bool(env, found);
}
static napi_value fn_change_batch_has_change_candidates_under(napi_env env, napi_callback_info info) {
  GET_ARGS(3); BatchArg b; char *sep = NULL;
  char *prefix = dup_str(env, args[1]); if (!prefix) return NULL;
  if (!dup_nullable_str(env, args[2], &sep)) { free(prefix); return NULL; }
  if (!arg_change_batch(env, args[0], &b)) { free(prefix); free(sep); return NULL; }
  bool found = ea->api.change_batch_has_change_candidates_under(&b.batch, prefix, sep);
  free_batch_arg(&b); free(prefix); free(sep); return make_bool(env, found);
}

static napi_value fn_subscription_cancel(napi_env env, napi_callback_info info) {
  GET_ARGS(1); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_SUB, true, &b)) return NULL;
  if (b && b->ptr) {
    mhkv_subscription *sub = (mhkv_subscription *)b->ptr;
    untrack_sub(ea, sub);
    b->ptr = NULL;
    ea->api.subscription_cancel(sub);
  }
  return get_undef(env);
}
static napi_value fn_store_subscribe(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  CallbackContext *ctx = make_cb_ctx(env, ea, args[1], CB_CHANGE);
  if (!ctx) return NULL;
  return wrap_tracked_sub(env, ea, ea->api.store_subscribe((mhkv_store *)b->ptr, ctx, c_change_cb, on_c_release));
}
static napi_value fn_store_subscribe_key(napi_env env, napi_callback_info info) {
  GET_ARGS(3); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *key = dup_str(env, args[1]); if (!key) return NULL;
  CallbackContext *ctx = make_cb_ctx(env, ea, args[2], CB_CHANGE);
  if (!ctx) { free(key); return NULL; }
  mhkv_subscription *sub =
    ea->api.store_subscribe_key((mhkv_store *)b->ptr, key, ctx, c_change_cb, on_c_release);
  free(key); return wrap_tracked_sub(env, ea, sub);
}
static napi_value fn_store_subscribe_under(napi_env env, napi_callback_info info) {
  GET_ARGS(4); HandleBox *b = NULL; char *sep = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *prefix = dup_str(env, args[1]); if (!prefix) return NULL;
  if (!dup_nullable_str(env, args[2], &sep)) { free(prefix); return NULL; }
  CallbackContext *ctx = make_cb_ctx(env, ea, args[3], CB_CHANGE);
  if (!ctx) { free(prefix); free(sep); return NULL; }
  mhkv_subscription *sub =
    ea->api.store_subscribe_under((mhkv_store *)b->ptr, prefix, sep, ctx, c_change_cb, on_c_release);
  free(prefix); free(sep); return wrap_tracked_sub(env, ea, sub);
}
DEF_STORE_VOID(store_check_for_external_changes, store_check_for_external_changes)
static napi_value fn_store_receive_change_message(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL; const void *message = NULL; size_t size = 0;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b) ||
      !arg_nullable_bytes(env, args[1], &message, &size)) return NULL;
  ea->api.store_receive_change_message((mhkv_store *)b->ptr, message, size);
  return get_undef(env);
}

// Lifecycle & maintenance
DEF_STORE_RET(store_is_suspended, make_bool, store_is_suspended)
DEF_STORE_VOID(store_suspend, store_suspend)
DEF_STORE_VOID(store_resume, store_resume)
DEF_STORE_RET(store_is_closed, make_bool, store_is_closed)
DEF_STORE_VOID(store_close, store_close)
DEF_STORE_RET(store_byte_size, make_size, store_byte_size)
DEF_STORE_RET(store_used_byte_size, make_size, store_used_byte_size)
DEF_STORE_VOID(store_trim, store_trim)
DEF_STORE_VOID(store_release_memory, store_release_memory)
DEF_STORE_RET(store_sync, make_i32, store_sync)
DEF_STORE_RET(store_is_expiry_enabled, make_bool, store_is_expiry_enabled)
DEF_STORE_RET(store_disable_expiry, make_i32, store_disable_expiry)

static napi_value fn_store_rekey(napi_env env, napi_callback_info info) {
  GET_ARGS(3); HandleBox *b = NULL; int32_t enc = 0; const void *key = NULL; size_t len = 0;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b) || !arg_i32(env, args[1], &enc) ||
      !arg_nullable_bytes(env, args[2], &key, &len)) return NULL;
  return make_i32(env, ea->api.store_rekey((mhkv_store *)b->ptr, enc, key, len));
}
static napi_value fn_store_back_up(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *bak = dup_str(env, args[1]); if (!bak) return NULL;
  mhkv_status st = ea->api.store_back_up((mhkv_store *)b->ptr, bak);
  free(bak); return make_i32(env, st);
}
static napi_value fn_store_restore(napi_env env, napi_callback_info info) {
  GET_ARGS(2); HandleBox *b = NULL;
  if (!unwrap_handle(env, args[0], &TAG_STORE, false, &b)) return NULL;
  char *bak = dup_str(env, args[1]); if (!bak) return NULL;
  bool restored = false;
  mhkv_status st = ea->api.store_restore((mhkv_store *)b->ptr, bak, &restored);
  free(bak); return make_status_obj(env, st, "restored", make_bool(env, restored));
}

// Directories
DEF_DIR_BOOL_QUERY(dir_contains_store, directory_contains_store)
DEF_DIR_BOOL_QUERY(dir_is_store_valid, directory_is_store_valid)
static napi_value fn_dir_remove_store(napi_env env, napi_callback_info info) {
  GET_ARGS(2);
  char *dir = dup_str(env, args[0]); if (!dir) return NULL;
  char *id = dup_str(env, args[1]); if (!id) { free(dir); return NULL; }
  bool removed = false;
  mhkv_status st = ea->api.directory_remove_store(dir, id, &removed);
  free(dir); free(id); return make_status_obj(env, st, "removed", make_bool(env, removed));
}
static napi_value fn_dir_remove_all_stores(napi_env env, napi_callback_info info) {
  GET_ARGS(1);
  char *dir = dup_str(env, args[0]); if (!dir) return NULL;
  size_t count = 0;
  mhkv_status st = ea->api.directory_remove_all_stores(dir, &count);
  free(dir); return make_status_obj(env, st, "count", make_size(env, count));
}
DEF_DIR_BACKUP_OP(dir_back_up_store, "backedUp", directory_back_up_store)
DEF_DIR_BACKUP_ALL_OP(dir_back_up_all_stores, directory_back_up_all_stores)
DEF_DIR_BACKUP_OP(dir_restore_store, "restored", directory_restore_store)
DEF_DIR_BACKUP_ALL_OP(dir_restore_all_stores, directory_restore_all_stores)

// Logging & integrity failures
static napi_value fn_log_minimum_level(napi_env env, napi_callback_info info) {
  GET_ARGS_0(); return make_i32(env, ea->api.log_minimum_level());
}
static napi_value fn_log_set_minimum_level(napi_env env, napi_callback_info info) {
  GET_ARGS(1); int32_t lvl = 0; if (!arg_i32(env, args[0], &lvl)) return NULL;
  ea->api.log_set_minimum_level(lvl); return get_undef(env);
}
static napi_value fn_log_set_handler(napi_env env, napi_callback_info info) {
  GET_ARGS(1); napi_valuetype t;
  if (napi_typeof(env, args[0], &t) != napi_ok) return throw_type(env, "Expected function or null");
  if (t == napi_null || t == napi_undefined) {
    ea->api.log_set_handler(NULL, NULL, NULL);
    ea->owns_log_handler = false;
    return get_undef(env);
  }
  CallbackContext *ctx = make_cb_ctx(env, ea, args[0], CB_LOG);
  if (!ctx) return NULL;
  ea->owns_log_handler = true;
  ea->api.log_set_handler(ctx, c_log_cb, on_c_release);
  return get_undef(env);
}
static napi_value fn_subscribe_to_integrity_failures(napi_env env, napi_callback_info info) {
  GET_ARGS(1);
  CallbackContext *ctx = make_cb_ctx(env, ea, args[0], CB_INTEGRITY);
  if (!ctx) return NULL;
  return wrap_tracked_sub(env, ea, ea->api.subscribe_to_integrity_failures(ctx, c_integrity_cb, on_c_release));
}

// MARK: - Dynamic loading & env cleanup

static void env_api_cleanup(void *arg) {
  EnvApi *ea = (EnvApi *)arg;
  if (!ea) return;
  atomic_store(&ea->closing, true);
  while (ea->active_subs) {
    SubNode *n = ea->active_subs;
    ea->active_subs = n->next;
    ea->api.subscription_cancel(n->sub);
    free(n);
  }
  if (ea->owns_log_handler) {
    ea->api.log_set_handler(NULL, NULL, NULL);
    ea->owns_log_handler = false;
  }
  pthread_mutex_lock(&ea->lock);
  ea->is_torn_down = true;
  pthread_mutex_unlock(&ea->lock);
  env_api_release_ref(ea);
}

// Single table driving both dlsym loading and JS property export for every function.
#define BIND_FN(field, sym_name, wrapper)                                                          \
  do {                                                                                             \
    void *sym = dlsym(dl, #sym_name);                                                              \
    if (!sym) { env_api_release_ref(ea); return throw_err(env, "Missing symbol in libmhkv: " #sym_name); }\
    memcpy(&ea->api.field, &sym, sizeof(sym));                                                     \
    napi_value fn;                                                                                 \
    if (napi_create_function(env, #sym_name, NAPI_AUTO_LENGTH, wrapper, ea, &fn) != napi_ok ||     \
        napi_set_named_property(env, obj, #sym_name, fn) != napi_ok) {                             \
      env_api_release_ref(ea); return NULL;                                                        \
    }                                                                                              \
  } while (0)

static napi_value fn_load_library(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  if (argc < 1) return throw_type(env, "loadLibrary(path) requires a library path");
  char *lib_path = dup_str(env, args[0]);
  if (!lib_path) return NULL;

  void *dl = dlopen(lib_path, RTLD_NOW | RTLD_LOCAL);
  free(lib_path);
  if (!dl) { const char *e = dlerror(); return throw_err(env, e ? e : "dlopen failed"); }

  EnvApi *ea = (EnvApi *)calloc(1, sizeof(EnvApi));
  if (!ea) return throw_err(env, "Out of memory");
  atomic_init(&ea->refcount, 1);
  pthread_mutex_init(&ea->lock, NULL);
  ea->env = env;
  ea->owner_thread = pthread_self();
  atomic_init(&ea->closing, false);

  napi_value obj;
  if (napi_create_object(env, &obj) != napi_ok) { env_api_release_ref(ea); return NULL; }

  // Verify ABI version before loading remaining symbols.
  BIND_FN(abi_version, mhkv_abi_version, fn_abi_version);
  if (ea->api.abi_version() != MHKV_ABI_VERSION) {
    env_api_release_ref(ea);
    return throw_err(env, "MHKV ABI version mismatch");
  }

  BIND_FN(status_message, mhkv_status_message, fn_status_message);
  BIND_FN(expiry_never, mhkv_expiry_never, fn_expiry_never);
  BIND_FN(expiry_after, mhkv_expiry_after, fn_expiry_after);
  BIND_FN(expiry_at, mhkv_expiry_at, fn_expiry_at);

  BIND_FN(external_changes_notifications_only, mhkv_external_changes_notifications_only, fn_external_changes_notifications_only);
  BIND_FN(external_changes_polling, mhkv_external_changes_polling, fn_external_changes_polling);
  BIND_FN(external_changes_manual, mhkv_external_changes_manual, fn_external_changes_manual);

  BIND_FN(configuration_create, mhkv_configuration_create, fn_config_create);
  BIND_FN(configuration_create_temporary, mhkv_configuration_create_temporary, fn_config_create_temporary);
  BIND_FN(configuration_destroy, mhkv_configuration_destroy, fn_config_destroy);
  BIND_FN(configuration_set_id, mhkv_configuration_set_id, fn_config_set_id);
  BIND_FN(configuration_set_directory, mhkv_configuration_set_directory, fn_config_set_directory);
  BIND_FN(configuration_directory, mhkv_configuration_directory, fn_config_directory);
  BIND_FN(configuration_set_mode, mhkv_configuration_set_mode, fn_config_set_mode);
  BIND_FN(configuration_set_read_only, mhkv_configuration_set_read_only, fn_config_set_read_only);
  BIND_FN(configuration_set_encryption, mhkv_configuration_set_encryption, fn_config_set_encryption);
  BIND_FN(configuration_set_expected_capacity, mhkv_configuration_set_expected_capacity, fn_config_set_expected_capacity);
  BIND_FN(configuration_set_opportunistic_compaction, mhkv_configuration_set_opportunistic_compaction, fn_config_set_opportunistic_compaction);
  BIND_FN(configuration_set_recovery, mhkv_configuration_set_recovery, fn_config_set_recovery);
  BIND_FN(configuration_set_file_protection, mhkv_configuration_set_file_protection, fn_config_set_file_protection);
  BIND_FN(configuration_set_compare_before_set, mhkv_configuration_set_compare_before_set, fn_config_set_compare_before_set);
  BIND_FN(configuration_set_item_size_limit, mhkv_configuration_set_item_size_limit, fn_config_set_item_size_limit);
  BIND_FN(configuration_set_default_expiry, mhkv_configuration_set_default_expiry, fn_config_set_default_expiry);
  BIND_FN(configuration_set_external_changes, mhkv_configuration_set_external_changes, fn_config_set_external_changes);
  BIND_FN(configuration_set_change_transport, mhkv_configuration_set_change_transport, fn_config_set_change_transport);

  BIND_FN(store_open, mhkv_store_open, fn_store_open);
  BIND_FN(store_destroy, mhkv_store_destroy, fn_store_destroy);

  BIND_FN(store_set_bool, mhkv_store_set_bool, fn_store_set_bool);
  BIND_FN(store_set_int32, mhkv_store_set_int32, fn_store_set_int32);
  BIND_FN(store_set_uint32, mhkv_store_set_uint32, fn_store_set_uint32);
  BIND_FN(store_set_int64, mhkv_store_set_int64, fn_store_set_int64);
  BIND_FN(store_set_uint64, mhkv_store_set_uint64, fn_store_set_uint64);
  BIND_FN(store_set_float, mhkv_store_set_float, fn_store_set_float);
  BIND_FN(store_set_double, mhkv_store_set_double, fn_store_set_double);
  BIND_FN(store_set_string, mhkv_store_set_string, fn_store_set_string);
  BIND_FN(store_set_bytes, mhkv_store_set_bytes, fn_store_set_bytes);
  BIND_FN(store_set_strings, mhkv_store_set_strings, fn_store_set_strings);

  BIND_FN(store_get_bool, mhkv_store_get_bool, fn_store_get_bool);
  BIND_FN(store_get_int32, mhkv_store_get_int32, fn_store_get_int32);
  BIND_FN(store_get_uint32, mhkv_store_get_uint32, fn_store_get_uint32);
  BIND_FN(store_get_int64, mhkv_store_get_int64, fn_store_get_int64);
  BIND_FN(store_get_uint64, mhkv_store_get_uint64, fn_store_get_uint64);
  BIND_FN(store_get_float, mhkv_store_get_float, fn_store_get_float);
  BIND_FN(store_get_double, mhkv_store_get_double, fn_store_get_double);
  BIND_FN(store_value_size, mhkv_store_value_size, fn_store_value_size);
  BIND_FN(store_get_string, mhkv_store_get_string, fn_store_get_string);
  BIND_FN(store_get_bytes, mhkv_store_get_bytes, fn_store_get_bytes);
  BIND_FN(store_get_strings, mhkv_store_get_strings, fn_store_get_strings);

  BIND_FN(store_contains, mhkv_store_contains, fn_store_contains);
  BIND_FN(store_count, mhkv_store_count, fn_store_count);
  BIND_FN(store_keys, mhkv_store_keys, fn_store_keys);
  BIND_FN(store_keys_under, mhkv_store_keys_under, fn_store_keys_under);

  BIND_FN(store_remove, mhkv_store_remove, fn_store_remove);
  BIND_FN(store_remove_many, mhkv_store_remove_many, fn_store_remove_many);
  BIND_FN(store_remove_under, mhkv_store_remove_under, fn_store_remove_under);
  BIND_FN(store_remove_all, mhkv_store_remove_all, fn_store_remove_all);
  BIND_FN(store_import_all, mhkv_store_import_all, fn_store_import_all);

  BIND_FN(store_with_exclusive_lock, mhkv_store_with_exclusive_lock, fn_store_with_exclusive_lock);
  BIND_FN(store_lock_exclusive, mhkv_store_lock_exclusive, fn_store_lock_exclusive);
  BIND_FN(store_unlock_exclusive, mhkv_store_unlock_exclusive, fn_store_unlock_exclusive);

  BIND_FN(change_batch_has_change_candidate, mhkv_change_batch_has_change_candidate, fn_change_batch_has_change_candidate);
  BIND_FN(change_batch_has_change_candidates_under, mhkv_change_batch_has_change_candidates_under, fn_change_batch_has_change_candidates_under);
  BIND_FN(subscription_cancel, mhkv_subscription_cancel, fn_subscription_cancel);
  BIND_FN(store_subscribe, mhkv_store_subscribe, fn_store_subscribe);
  BIND_FN(store_subscribe_key, mhkv_store_subscribe_key, fn_store_subscribe_key);
  BIND_FN(store_subscribe_under, mhkv_store_subscribe_under, fn_store_subscribe_under);
  BIND_FN(store_check_for_external_changes, mhkv_store_check_for_external_changes, fn_store_check_for_external_changes);
  BIND_FN(store_receive_change_message, mhkv_store_receive_change_message, fn_store_receive_change_message);

  BIND_FN(store_is_suspended, mhkv_store_is_suspended, fn_store_is_suspended);
  BIND_FN(store_suspend, mhkv_store_suspend, fn_store_suspend);
  BIND_FN(store_resume, mhkv_store_resume, fn_store_resume);
  BIND_FN(store_is_closed, mhkv_store_is_closed, fn_store_is_closed);
  BIND_FN(store_close, mhkv_store_close, fn_store_close);

  BIND_FN(store_byte_size, mhkv_store_byte_size, fn_store_byte_size);
  BIND_FN(store_used_byte_size, mhkv_store_used_byte_size, fn_store_used_byte_size);
  BIND_FN(store_trim, mhkv_store_trim, fn_store_trim);
  BIND_FN(store_release_memory, mhkv_store_release_memory, fn_store_release_memory);
  BIND_FN(store_sync, mhkv_store_sync, fn_store_sync);
  BIND_FN(store_is_expiry_enabled, mhkv_store_is_expiry_enabled, fn_store_is_expiry_enabled);
  BIND_FN(store_disable_expiry, mhkv_store_disable_expiry, fn_store_disable_expiry);
  BIND_FN(store_rekey, mhkv_store_rekey, fn_store_rekey);
  BIND_FN(store_back_up, mhkv_store_back_up, fn_store_back_up);
  BIND_FN(store_restore, mhkv_store_restore, fn_store_restore);

  BIND_FN(directory_contains_store, mhkv_directory_contains_store, fn_dir_contains_store);
  BIND_FN(directory_is_store_valid, mhkv_directory_is_store_valid, fn_dir_is_store_valid);
  BIND_FN(directory_remove_store, mhkv_directory_remove_store, fn_dir_remove_store);
  BIND_FN(directory_remove_all_stores, mhkv_directory_remove_all_stores, fn_dir_remove_all_stores);
  BIND_FN(directory_back_up_store, mhkv_directory_back_up_store, fn_dir_back_up_store);
  BIND_FN(directory_back_up_all_stores, mhkv_directory_back_up_all_stores, fn_dir_back_up_all_stores);
  BIND_FN(directory_restore_store, mhkv_directory_restore_store, fn_dir_restore_store);
  BIND_FN(directory_restore_all_stores, mhkv_directory_restore_all_stores, fn_dir_restore_all_stores);

  BIND_FN(log_minimum_level, mhkv_log_minimum_level, fn_log_minimum_level);
  BIND_FN(log_set_minimum_level, mhkv_log_set_minimum_level, fn_log_set_minimum_level);
  BIND_FN(log_set_handler, mhkv_log_set_handler, fn_log_set_handler);
  BIND_FN(subscribe_to_integrity_failures, mhkv_subscribe_to_integrity_failures, fn_subscribe_to_integrity_failures);

  napi_add_env_cleanup_hook(env, env_api_cleanup, ea);
  return obj;
}

static napi_value init_addon(napi_env env, napi_value exports) {
  napi_value fn;
  if (napi_create_function(env, "loadLibrary", NAPI_AUTO_LENGTH, fn_load_library, NULL, &fn) != napi_ok) {
    return NULL;
  }
  napi_set_named_property(env, exports, "loadLibrary", fn);
  return exports;
}

NAPI_MODULE(mhkv, init_addon)
