// The callbacks that a WebAssembly host gives to the functions of `mhkv.h`.
//
// A callback is a pointer to a function of the module, and a host such as JavaScript cannot make
// one from a function of its own in every engine. So the module imports the functions below from
// "mhkv", and exports a pointer to each. A host passes the pointers to `mhkv.h`'s functions, along
// with a context that tells it which of its own functions a call is for.

#include "mhkv.h"

#define IMPORT(name) __attribute__((import_module("mhkv"), import_name(#name))) extern
#define EXPORT(name) __attribute__((export_name(#name)))

IMPORT(change) void host_change(void *context, const mhkv_change_batch *batch);
IMPORT(locked) void host_locked(void *context, mhkv_store *store);
IMPORT(log) void host_log(
  void *context, mhkv_log_level level, const char *text, const char *file, const char *function,
  int32_t line);
IMPORT(integrity_failure) void host_integrity_failure(
  void *context, const char *id, mhkv_integrity_failure_kind kind);
IMPORT(release) void host_release(void *context);

EXPORT(mhkv_wasm_change_callback) mhkv_change_callback mhkv_wasm_change_callback(void) {
  return host_change;
}

EXPORT(mhkv_wasm_locked_callback) mhkv_locked_callback mhkv_wasm_locked_callback(void) {
  return host_locked;
}

EXPORT(mhkv_wasm_log_callback) mhkv_log_callback mhkv_wasm_log_callback(void) {
  return host_log;
}

EXPORT(mhkv_wasm_integrity_failure_callback)
mhkv_integrity_failure_callback mhkv_wasm_integrity_failure_callback(void) {
  return host_integrity_failure;
}

EXPORT(mhkv_wasm_context_release) mhkv_context_release mhkv_wasm_context_release(void) {
  return host_release;
}
