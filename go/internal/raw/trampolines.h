#ifndef MHKV_GO_TRAMPOLINES_H
#define MHKV_GO_TRAMPOLINES_H

#include <stdint.h>
#include "mhkv.h"

uint64_t mhkv_go_current_thread_id(void);

void mhkv_go_store_with_exclusive_lock(
  mhkv_store *store, uintptr_t handle);

mhkv_subscription *mhkv_go_store_subscribe(
  mhkv_store *store, uintptr_t handle);

mhkv_subscription *mhkv_go_store_subscribe_key(
  mhkv_store *store, const char *key, uintptr_t handle);

mhkv_subscription *mhkv_go_store_subscribe_under(
  mhkv_store *store, const char *prefix, const char *separator,
  uintptr_t handle);

void mhkv_go_log_set_handler(uintptr_t handle);
void mhkv_go_log_clear_handler(void);

mhkv_subscription *mhkv_go_subscribe_to_integrity_failures(
  uintptr_t handle);

#endif
