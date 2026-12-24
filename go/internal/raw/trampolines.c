#include "trampolines.h"
#include <pthread.h>

extern void mhkvGoLockedCallback(uintptr_t handle, mhkv_store *store);
extern void mhkvGoChangeCallback(uintptr_t handle, const mhkv_change_batch *batch);
extern void mhkvGoLogCallback(
  uintptr_t handle, mhkv_log_level level, const char *text,
  const char *file, const char *function, int32_t line);
extern void mhkvGoIntegrityFailureCallback(
  uintptr_t handle, const char *id, mhkv_integrity_failure_kind kind);
extern void mhkvGoContextRelease(uintptr_t handle);

static void locked_trampoline(void *context, mhkv_store *store) {
  mhkvGoLockedCallback((uintptr_t)context, store);
}

static void change_trampoline(void *context, const mhkv_change_batch *batch) {
  mhkvGoChangeCallback((uintptr_t)context, batch);
}

static void log_trampoline(
  void *context, mhkv_log_level level, const char *text,
  const char *file, const char *function, int32_t line) {
  mhkvGoLogCallback((uintptr_t)context, level, text, file, function, line);
}

static void integrity_trampoline(
  void *context, const char *id, mhkv_integrity_failure_kind kind) {
  mhkvGoIntegrityFailureCallback((uintptr_t)context, id, kind);
}

static void release_trampoline(void *context) {
  mhkvGoContextRelease((uintptr_t)context);
}

uint64_t mhkv_go_current_thread_id(void) {
  return (uint64_t)(uintptr_t)pthread_self();
}

void mhkv_go_store_with_exclusive_lock(
  mhkv_store *store, uintptr_t handle) {
  mhkv_store_with_exclusive_lock(store, (void *)handle, locked_trampoline);
}

mhkv_subscription *mhkv_go_store_subscribe(
  mhkv_store *store, uintptr_t handle) {
  return mhkv_store_subscribe(
    store, (void *)handle, change_trampoline, release_trampoline);
}

mhkv_subscription *mhkv_go_store_subscribe_key(
  mhkv_store *store, const char *key, uintptr_t handle) {
  return mhkv_store_subscribe_key(
    store, key, (void *)handle, change_trampoline, release_trampoline);
}

mhkv_subscription *mhkv_go_store_subscribe_under(
  mhkv_store *store, const char *prefix, const char *separator,
  uintptr_t handle) {
  return mhkv_store_subscribe_under(
    store, prefix, separator, (void *)handle, change_trampoline, release_trampoline);
}

void mhkv_go_log_set_handler(uintptr_t handle) {
  mhkv_log_set_handler((void *)handle, log_trampoline, release_trampoline);
}

void mhkv_go_log_clear_handler(void) {
  mhkv_log_set_handler(NULL, NULL, NULL);
}

mhkv_subscription *mhkv_go_subscribe_to_integrity_failures(
  uintptr_t handle) {
  return mhkv_subscribe_to_integrity_failures(
    (void *)handle, integrity_trampoline, release_trampoline);
}
