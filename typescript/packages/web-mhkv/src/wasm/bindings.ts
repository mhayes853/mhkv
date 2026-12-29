import type {
  MHKVRaw,
  RawChangeBatch,
  StoreHandle,
  SubscriptionHandle,
} from 'mhkv-core/raw';
import { type Caller, read, result, type Result } from './caller.js';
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

/** Every function of `mhkv.h`, over a module. */
export function createBindings(caller: Caller, callbacks: Callbacks): MHKVRaw {
  const { exports, memory, scratch } = caller;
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

  /** A callback, as the parameters that follow a context's in every function that takes one. */
  const listener =
    (pointer: number): Parameter<(...parameters: never[]) => void> =>
    (callback) => [callbacks.add(callback), pointer, callbackPointers.release];
  const onChange: Parameter<(batch: RawChangeBatch) => void> = listener(callbackPointers.change);
  const subscribed: Result<SubscriptionHandle> = wrapped(subscriptionKind);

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

  const configurationDirectory = caller.copying(
    'mhkv_configuration_directory',
    [configuration],
    1,
    asText,
  );
  const storeKeys = caller.copying('mhkv_store_keys', [store], 0, asTexts);
  const storeKeysUnder = caller.copying(
    'mhkv_store_keys_under',
    [store, text, optionalText],
    0,
    asTexts,
  );

  return {
    // Version & status
    mhkv_abi_version: caller.returning('mhkv_abi_version', [], result.uint32),
    mhkv_status_message: caller.returning('mhkv_status_message', [number], (pointer) =>
      memory.terminatedText(Number(pointer)),
    ),

    // Expiry
    mhkv_expiry_never: caller.returning('mhkv_expiry_never', [], result.uint64),
    mhkv_expiry_after: caller.returning('mhkv_expiry_after', [number], result.uint64),
    mhkv_expiry_at: caller.returning('mhkv_expiry_at', [number], result.uint64),

    // External changes
    mhkv_external_changes_notifications_only: caller.returning(
      'mhkv_external_changes_notifications_only',
      [],
      result.uint64,
    ),
    mhkv_external_changes_polling: caller.returning(
      'mhkv_external_changes_polling',
      [number, bool],
      result.uint64,
    ),
    mhkv_external_changes_manual: caller.returning(
      'mhkv_external_changes_manual',
      [],
      result.uint64,
    ),

    // Configuration
    mhkv_configuration_create: caller.returning(
      'mhkv_configuration_create',
      [text, number],
      wrapped(configurationKind),
    ),
    mhkv_configuration_create_temporary: caller.returning(
      'mhkv_configuration_create_temporary',
      [],
      wrapped(configurationKind),
    ),
    mhkv_configuration_destroy(value) {
      exports.mhkv_configuration_destroy(configurationKind.take(value) ?? 0);
    },
    mhkv_configuration_directory: (value) => configurationDirectory(value) ?? '',
    mhkv_configuration_set_id: caller.returning(
      'mhkv_configuration_set_id',
      [configuration, text],
      result.nothing,
    ),
    mhkv_configuration_set_directory: caller.returning(
      'mhkv_configuration_set_directory',
      [configuration, text],
      result.nothing,
    ),
    mhkv_configuration_set_mode: caller.returning(
      'mhkv_configuration_set_mode',
      [configuration, number],
      result.nothing,
    ),
    mhkv_configuration_set_read_only: caller.returning(
      'mhkv_configuration_set_read_only',
      [configuration, bool],
      result.nothing,
    ),
    mhkv_configuration_set_encryption: caller.returning(
      'mhkv_configuration_set_encryption',
      [configuration, number, optionalBytes],
      result.nothing,
    ),
    mhkv_configuration_set_expected_capacity: caller.returning(
      'mhkv_configuration_set_expected_capacity',
      [configuration, size],
      result.nothing,
    ),
    mhkv_configuration_set_opportunistic_compaction: caller.returning(
      'mhkv_configuration_set_opportunistic_compaction',
      [configuration, number],
      result.nothing,
    ),
    mhkv_configuration_set_recovery: caller.returning(
      'mhkv_configuration_set_recovery',
      [configuration, number],
      result.nothing,
    ),
    mhkv_configuration_set_file_protection: caller.returning(
      'mhkv_configuration_set_file_protection',
      [configuration, number],
      result.nothing,
    ),
    mhkv_configuration_set_compare_before_set: caller.returning(
      'mhkv_configuration_set_compare_before_set',
      [configuration, bool],
      result.nothing,
    ),
    mhkv_configuration_set_item_size_limit: caller.returning(
      'mhkv_configuration_set_item_size_limit',
      [configuration, size],
      result.nothing,
    ),
    mhkv_configuration_set_default_expiry: caller.returning(
      'mhkv_configuration_set_default_expiry',
      [configuration, uint64],
      result.nothing,
    ),
    mhkv_configuration_set_external_changes: caller.returning(
      'mhkv_configuration_set_external_changes',
      [configuration, uint64],
      result.nothing,
    ),

    // Stores
    mhkv_store_open: caller.reporting(
      'mhkv_store_open',
      [configuration],
      'store',
      (view, out): StoreHandle | null => {
        const pointer = view.getUint32(out, true);
        return pointer === 0 ? null : storeKind.wrap(pointer);
      },
    ),
    mhkv_store_destroy(value) {
      exports.mhkv_store_destroy(storeKind.take(value) ?? 0);
    },

    // Writes
    mhkv_store_set_bool: caller.returning(
      'mhkv_store_set_bool',
      [store, text, bool, uint64],
      result.bool,
    ),
    mhkv_store_set_int32: caller.returning(
      'mhkv_store_set_int32',
      [store, text, number, uint64],
      result.bool,
    ),
    mhkv_store_set_uint32: caller.returning(
      'mhkv_store_set_uint32',
      [store, text, number, uint64],
      result.bool,
    ),
    mhkv_store_set_int64: caller.returning(
      'mhkv_store_set_int64',
      [store, text, int64, uint64],
      result.bool,
    ),
    mhkv_store_set_uint64: caller.returning(
      'mhkv_store_set_uint64',
      [store, text, uint64, uint64],
      result.bool,
    ),
    mhkv_store_set_float: caller.returning(
      'mhkv_store_set_float',
      [store, text, number, uint64],
      result.bool,
    ),
    mhkv_store_set_double: caller.returning(
      'mhkv_store_set_double',
      [store, text, number, uint64],
      result.bool,
    ),
    mhkv_store_set_string: caller.returning(
      'mhkv_store_set_string',
      [store, text, text, uint64],
      result.bool,
    ),
    mhkv_store_set_bytes: caller.returning(
      'mhkv_store_set_bytes',
      [store, text, optionalBytes, uint64],
      result.bool,
    ),
    mhkv_store_set_strings: caller.returning(
      'mhkv_store_set_strings',
      [store, text, texts, uint64],
      result.bool,
    ),

    // Reads
    mhkv_store_get_bool: caller.finding('mhkv_store_get_bool', [store, text], read.bool),
    mhkv_store_get_int32: caller.finding('mhkv_store_get_int32', [store, text], read.int32),
    mhkv_store_get_uint32: caller.finding('mhkv_store_get_uint32', [store, text], read.uint32),
    mhkv_store_get_int64: caller.finding('mhkv_store_get_int64', [store, text], read.int64),
    mhkv_store_get_uint64: caller.finding('mhkv_store_get_uint64', [store, text], read.uint64),
    mhkv_store_get_float: caller.finding('mhkv_store_get_float', [store, text], read.float),
    mhkv_store_get_double: caller.finding('mhkv_store_get_double', [store, text], read.double),
    mhkv_store_value_size: caller.finding('mhkv_store_value_size', [store, text], read.uint32),
    mhkv_store_get_string: caller.copying('mhkv_store_get_string', [store, text], 1, asText),
    mhkv_store_get_bytes: caller.copying('mhkv_store_get_bytes', [store, text], 0, asBytes),
    mhkv_store_get_strings: caller.copying('mhkv_store_get_strings', [store, text], 0, asTexts),

    // Keys & removal
    mhkv_store_contains: caller.returning('mhkv_store_contains', [store, text], result.bool),
    mhkv_store_count: caller.returning('mhkv_store_count', [store], result.uint32),
    mhkv_store_keys: (value) => storeKeys(value) ?? [],
    mhkv_store_keys_under: (value, prefix, separator) =>
      storeKeysUnder(value, prefix, separator) ?? [],
    mhkv_store_remove: caller.returning('mhkv_store_remove', [store, text], result.bool),
    mhkv_store_remove_many: caller.returning(
      'mhkv_store_remove_many',
      [store, texts],
      result.nothing,
    ),
    mhkv_store_remove_under: caller.returning(
      'mhkv_store_remove_under',
      [store, text, optionalText],
      result.nothing,
    ),
    mhkv_store_remove_all: caller.returning('mhkv_store_remove_all', [store, bool], result.nothing),
    mhkv_store_import_all: caller.returning(
      'mhkv_store_import_all',
      [store, store],
      result.uint32,
    ),

    // Exclusive access
    mhkv_store_with_exclusive_lock(value, body) {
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
        exports.mhkv_store_with_exclusive_lock(pointer, context, callbackPointers.locked);
      } finally {
        callbacks.release(context);
      }
      if (failure) throw failure.error;
    },
    mhkv_store_lock_exclusive: caller.returning('mhkv_store_lock_exclusive', [store], result.bool),
    mhkv_store_unlock_exclusive: caller.returning(
      'mhkv_store_unlock_exclusive',
      [store],
      result.bool,
    ),

    // Changes
    mhkv_change_batch_has_change_candidate: caller.returning(
      'mhkv_change_batch_has_change_candidate',
      [changeBatch, text],
      result.bool,
    ),
    mhkv_change_batch_has_change_candidates_under: caller.returning(
      'mhkv_change_batch_has_change_candidates_under',
      [changeBatch, text, optionalText],
      result.bool,
    ),
    mhkv_subscription_cancel(value) {
      exports.mhkv_subscription_cancel(subscriptionKind.take(value) ?? 0);
    },
    mhkv_store_subscribe: caller.returning('mhkv_store_subscribe', [store, onChange], subscribed),
    mhkv_store_subscribe_key: caller.returning(
      'mhkv_store_subscribe_key',
      [store, text, onChange],
      subscribed,
    ),
    mhkv_store_subscribe_under: caller.returning(
      'mhkv_store_subscribe_under',
      [store, text, optionalText, onChange],
      subscribed,
    ),
    mhkv_store_check_for_external_changes: caller.returning(
      'mhkv_store_check_for_external_changes',
      [store],
      result.nothing,
    ),

    // Suspension & closing
    mhkv_store_is_suspended: caller.returning('mhkv_store_is_suspended', [store], result.bool),
    mhkv_store_suspend: caller.returning('mhkv_store_suspend', [store], result.nothing),
    mhkv_store_resume: caller.returning('mhkv_store_resume', [store], result.nothing),
    mhkv_store_is_closed: caller.returning('mhkv_store_is_closed', [store], result.bool),
    mhkv_store_close: caller.returning('mhkv_store_close', [store], result.nothing),

    // Maintenance & backup
    mhkv_store_byte_size: caller.returning('mhkv_store_byte_size', [store], result.uint32),
    mhkv_store_used_byte_size: caller.returning(
      'mhkv_store_used_byte_size',
      [store],
      result.uint32,
    ),
    mhkv_store_trim: caller.returning('mhkv_store_trim', [store], result.nothing),
    mhkv_store_release_memory: caller.returning(
      'mhkv_store_release_memory',
      [store],
      result.nothing,
    ),
    mhkv_store_sync: caller.returning('mhkv_store_sync', [store], result.int32),
    mhkv_store_is_expiry_enabled: caller.returning(
      'mhkv_store_is_expiry_enabled',
      [store],
      result.bool,
    ),
    mhkv_store_disable_expiry: caller.returning(
      'mhkv_store_disable_expiry',
      [store],
      result.int32,
    ),
    mhkv_store_rekey: caller.returning(
      'mhkv_store_rekey',
      [store, number, optionalBytes],
      result.int32,
    ),
    mhkv_store_back_up: caller.returning('mhkv_store_back_up', [store, text], result.int32),
    mhkv_store_restore: caller.reporting(
      'mhkv_store_restore',
      [store, text],
      'restored',
      read.bool,
    ),

    // Directories
    mhkv_directory_contains_store: caller.returning(
      'mhkv_directory_contains_store',
      [text, text],
      result.bool,
    ),
    mhkv_directory_is_store_valid: caller.returning(
      'mhkv_directory_is_store_valid',
      [text, text],
      result.bool,
    ),
    mhkv_directory_remove_store: caller.reporting(
      'mhkv_directory_remove_store',
      [text, text],
      'removed',
      read.bool,
    ),
    mhkv_directory_remove_all_stores: caller.reporting(
      'mhkv_directory_remove_all_stores',
      [text],
      'count',
      read.uint32,
    ),
    mhkv_directory_back_up_store: caller.reporting(
      'mhkv_directory_back_up_store',
      [text, text, text],
      'backedUp',
      read.bool,
    ),
    mhkv_directory_back_up_all_stores: caller.reporting(
      'mhkv_directory_back_up_all_stores',
      [text, text],
      'count',
      read.uint32,
    ),
    mhkv_directory_restore_store: caller.reporting(
      'mhkv_directory_restore_store',
      [text, text, text],
      'restored',
      read.bool,
    ),
    mhkv_directory_restore_all_stores: caller.reporting(
      'mhkv_directory_restore_all_stores',
      [text, text],
      'count',
      read.uint32,
    ),

    // Logging & integrity failures
    mhkv_log_minimum_level: caller.returning('mhkv_log_minimum_level', [], result.int32),
    mhkv_log_set_minimum_level: caller.returning(
      'mhkv_log_set_minimum_level',
      [number],
      result.nothing,
    ),
    mhkv_log_set_handler(handler) {
      if (handler === null) exports.mhkv_log_set_handler(0, 0, 0);
      else exports.mhkv_log_set_handler(...listener(callbackPointers.log)(handler, scratch));
    },
    mhkv_subscribe_to_integrity_failures: caller.returning(
      'mhkv_subscribe_to_integrity_failures',
      [listener(callbackPointers.integrityFailure)],
      subscribed,
    ),
  };
}
