import type {
  ConfigurationHandle,
  MHKVRaw,
  RawChangeBatch,
  StoreHandle,
  SubscriptionHandle,
} from 'mhkv-core/raw';
import { type Binding, type Caller, read, type Reader, result, type Result } from './caller.js';
import { type Callbacks, CHANGE_BATCH } from './callbacks.js';
import { configurationKind, type HandleKind, storeKind, subscriptionKind } from './handles.js';
import {
  bool,
  handle,
  int64,
  number,
  optionalBytes,
  optionalText,
  type Parameter,
  size,
  text,
  texts,
  uint64,
} from './parameters.js';

type Bindings = { readonly [Name in keyof MHKVRaw]: (name: Name) => MHKVRaw[Name] };

/** Every function of `mhkv.h`, over a module. */
export function createBindings(caller: Caller, callbacks: Callbacks): MHKVRaw {
  const { exports, memory, scratch } = caller;
  const { returning, finding, reporting, copying } = caller;
  const { nothing, int32, uint32 } = result;
  const configuration = handle(configurationKind);
  const store = handle(storeKind);
  const callbackPointers = {
    change: exports.mhkv_wasm_change_callback(),
    locked: exports.mhkv_wasm_locked_callback(),
    log: exports.mhkv_wasm_log_callback(),
    integrityFailure: exports.mhkv_wasm_integrity_failure_callback(),
    release: exports.mhkv_wasm_context_release(),
  };

  const wrapped =
    <T extends object>(kind: HandleKind<T>): Result<T> =>
    (pointer) =>
      kind.wrap(Number(pointer));
  const configured = wrapped(configurationKind);
  const subscribed = wrapped(subscriptionKind);
  const opened: Reader<StoreHandle | null> = (view, out) => {
    const pointer = view.getUint32(out, true);
    return pointer === 0 ? null : storeKind.wrap(pointer);
  };

  /** A callback, as the parameters that follow a context's in every function that takes one. */
  const listener =
    (pointer: number): Parameter<(...parameters: never[]) => void> =>
    (callback) => [callbacks.add(callback), pointer, callbackPointers.release];
  const onChange: Parameter<(batch: RawChangeBatch) => void> = listener(callbackPointers.change);
  const onLog = listener(callbackPointers.log);

  /** A change batch, written out for the length of one call. */
  const changeBatch: Parameter<RawChangeBatch> = (batch) => {
    if (typeof batch?.kind !== 'number' || !Array.isArray(batch.keys)) {
      throw new TypeError('Expected a change batch');
    }
    const keys = batch.keys.map((key) => text(key, scratch)[0] as number);
    const list = scratch.allocate(keys.length * 4);
    const pointer = scratch.allocate(CHANGE_BATCH.size);
    const { view } = memory;
    keys.forEach((key, index) => view.setUint32(list + index * 4, key, true));
    view.setUint32(pointer + CHANGE_BATCH.kind, batch.kind, true);
    view.setInt32(pointer + CHANGE_BATCH.wholeStoreReason, batch.wholeStoreReason, true);
    view.setUint8(pointer + CHANGE_BATCH.isExternal, Number(batch.isExternal));
    view.setUint32(pointer + CHANGE_BATCH.keys, list, true);
    view.setUint32(pointer + CHANGE_BATCH.keyCount, keys.length, true);
    return [pointer];
  };

  const asText = (pointer: number, length: number) => memory.text(pointer, length);
  const asBytes = (pointer: number, length: number) => memory.slice(pointer, length).slice();
  const asTexts = (pointer: number, length: number) =>
    memory.text(pointer, length).split('\0').slice(0, -1);

  // What many functions have in common.
  const destroying =
    <T extends object>(kind: HandleKind<T>): Binding<[T | null], void> =>
    (name) =>
    (value) =>
      void exports[name](kind.take(value) ?? 0);
  const configuring = <T>(value: Parameter<T>) => returning([configuration, value], nothing);
  const setting = <T>(value: Parameter<T>) => returning([store, text, value, uint64], result.bool);
  const getting = <T>(reader: Reader<T>) => finding([store, text], reader);
  const asking = <T>(convert: Result<T>) => returning([store], convert);
  const doing = asking(nothing);
  /** For a function that returns nothing, as there always is a value to copy. */
  const always = <A extends unknown[], T>(binding: Binding<A, T | undefined>) =>
    binding as Binding<A, T>;

  const bindings: Bindings = {
    // Version & status
    mhkv_abi_version: returning([], uint32),
    mhkv_status_message: returning([number], (pointer) => memory.terminatedText(Number(pointer))),

    // Expiry
    mhkv_expiry_never: returning([], result.uint64),
    mhkv_expiry_after: returning([number], result.uint64),
    mhkv_expiry_at: returning([number], result.uint64),

    // External changes
    mhkv_external_changes_notifications_only: returning([], result.uint64),
    mhkv_external_changes_polling: returning([number, bool], result.uint64),
    mhkv_external_changes_manual: returning([], result.uint64),

    // Configuration
    mhkv_configuration_create: returning([text, number], configured),
    mhkv_configuration_create_temporary: returning([], configured),
    mhkv_configuration_destroy: destroying<ConfigurationHandle>(configurationKind),
    mhkv_configuration_directory: always(copying([configuration], 1, asText)),
    mhkv_configuration_set_id: configuring(text),
    mhkv_configuration_set_directory: configuring(text),
    mhkv_configuration_set_mode: configuring(number),
    mhkv_configuration_set_read_only: configuring(bool),
    mhkv_configuration_set_encryption: returning([configuration, number, optionalBytes], nothing),
    mhkv_configuration_set_expected_capacity: configuring(size),
    mhkv_configuration_set_opportunistic_compaction: configuring(number),
    mhkv_configuration_set_recovery: configuring(number),
    mhkv_configuration_set_file_protection: configuring(number),
    mhkv_configuration_set_compare_before_set: configuring(bool),
    mhkv_configuration_set_item_size_limit: configuring(size),
    mhkv_configuration_set_default_expiry: configuring(uint64),
    mhkv_configuration_set_external_changes: configuring(uint64),

    // Stores
    mhkv_store_open: reporting([configuration], 'store', opened),
    mhkv_store_destroy: destroying<StoreHandle>(storeKind),

    // Writes
    mhkv_store_set_bool: setting(bool),
    mhkv_store_set_int32: setting(number),
    mhkv_store_set_uint32: setting(number),
    mhkv_store_set_int64: setting(int64),
    mhkv_store_set_uint64: setting(uint64),
    mhkv_store_set_float: setting(number),
    mhkv_store_set_double: setting(number),
    mhkv_store_set_string: setting(text),
    mhkv_store_set_bytes: setting(optionalBytes),
    mhkv_store_set_strings: setting(texts),

    // Reads
    mhkv_store_get_bool: getting(read.bool),
    mhkv_store_get_int32: getting(read.int32),
    mhkv_store_get_uint32: getting(read.uint32),
    mhkv_store_get_int64: getting(read.int64),
    mhkv_store_get_uint64: getting(read.uint64),
    mhkv_store_get_float: getting(read.float),
    mhkv_store_get_double: getting(read.double),
    mhkv_store_value_size: getting(read.uint32),
    mhkv_store_get_string: copying([store, text], 1, asText),
    mhkv_store_get_bytes: copying([store, text], 0, asBytes),
    mhkv_store_get_strings: copying([store, text], 0, asTexts),

    // Keys & removal
    mhkv_store_contains: returning([store, text], result.bool),
    mhkv_store_count: asking(uint32),
    mhkv_store_keys: always(copying([store], 0, asTexts)),
    mhkv_store_keys_under: always(copying([store, text, optionalText], 0, asTexts)),
    mhkv_store_remove: returning([store, text], result.bool),
    mhkv_store_remove_many: returning([store, texts], nothing),
    mhkv_store_remove_under: returning([store, text, optionalText], nothing),
    mhkv_store_remove_all: returning([store, bool], nothing),
    mhkv_store_import_all: returning([store, store], uint32),

    // Exclusive access
    mhkv_store_with_exclusive_lock: (name) => (value, body) => {
      const pointer = storeKind.pointer(value);
      let failure: { readonly error: unknown } | undefined;
      const context = callbacks.add(() => {
        try {
          body(value);
        } catch (error) {
          failure = { error };
        }
      });
      try {
        exports[name](pointer, context, callbackPointers.locked);
      } finally {
        callbacks.release(context);
      }
      if (failure) throw failure.error;
    },
    mhkv_store_lock_exclusive: asking(result.bool),
    mhkv_store_unlock_exclusive: asking(result.bool),

    // Changes
    mhkv_change_batch_has_change_candidate: returning([changeBatch, text], result.bool),
    mhkv_change_batch_has_change_candidates_under: returning(
      [changeBatch, text, optionalText],
      result.bool,
    ),
    mhkv_subscription_cancel: destroying<SubscriptionHandle>(subscriptionKind),
    mhkv_store_subscribe: returning([store, onChange], subscribed),
    mhkv_store_subscribe_key: returning([store, text, onChange], subscribed),
    mhkv_store_subscribe_under: returning([store, text, optionalText, onChange], subscribed),
    mhkv_store_check_for_external_changes: doing,

    // Suspension & closing
    mhkv_store_is_suspended: asking(result.bool),
    mhkv_store_suspend: doing,
    mhkv_store_resume: doing,
    mhkv_store_is_closed: asking(result.bool),
    mhkv_store_close: doing,

    // Maintenance & backup
    mhkv_store_byte_size: asking(uint32),
    mhkv_store_used_byte_size: asking(uint32),
    mhkv_store_trim: doing,
    mhkv_store_release_memory: doing,
    mhkv_store_sync: asking(int32),
    mhkv_store_is_expiry_enabled: asking(result.bool),
    mhkv_store_disable_expiry: asking(int32),
    mhkv_store_rekey: returning([store, number, optionalBytes], int32),
    mhkv_store_back_up: returning([store, text], int32),
    mhkv_store_restore: reporting([store, text], 'restored', read.bool),

    // Directories
    mhkv_directory_contains_store: returning([text, text], result.bool),
    mhkv_directory_is_store_valid: returning([text, text], result.bool),
    mhkv_directory_remove_store: reporting([text, text], 'removed', read.bool),
    mhkv_directory_remove_all_stores: reporting([text], 'count', read.uint32),
    mhkv_directory_back_up_store: reporting([text, text, text], 'backedUp', read.bool),
    mhkv_directory_back_up_all_stores: reporting([text, text], 'count', read.uint32),
    mhkv_directory_restore_store: reporting([text, text, text], 'restored', read.bool),
    mhkv_directory_restore_all_stores: reporting([text, text], 'count', read.uint32),

    // Logging & integrity failures
    mhkv_log_minimum_level: returning([], int32),
    mhkv_log_set_minimum_level: returning([number], nothing),
    mhkv_log_set_handler: (name) => (handler) =>
      void exports[name](...(handler === null ? [0, 0, 0] : onLog(handler, scratch))),
    mhkv_subscribe_to_integrity_failures: returning(
      [listener(callbackPointers.integrityFailure)],
      subscribed,
    ),
  };
  return Object.fromEntries(
    Object.entries(bindings).map(([name, bind]) => [
      name,
      (bind as (name: string) => unknown)(name),
    ]),
  ) as unknown as MHKVRaw;
}
