import {
  decodeJson,
  type AnyJsonOptions,
  type JsonKeyOptions,
  type SchemaJsonReadOptions,
} from '../json.js';
import {
  KEY_READ,
  keyNamesOf,
  type KeyReader,
  type KeyValueReader,
  type MMKVKey,
  type NamedKey,
} from '../keys.js';
import {
  MHKV_CHANGE_EXTERNAL_KEYS,
  MHKV_CHANGE_LOCAL_KEYS,
  MHKV_CHANGE_WHOLE_STORE,
  MHKV_WHOLE_STORE_REASON_CLOSED,
  MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE,
  MHKV_WHOLE_STORE_REASON_NONE,
  MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP,
  MHKV_WHOLE_STORE_REASON_RESUMED,
  type MHKVRaw,
  type RawChangeBatch,
} from '../raw.js';
import type { SchemaOutput, StandardSchemaV1 } from '../standard-schema.js';

/**
 * Why any key of a store may read differently.
 *
 * - `'external-change'`: another process changed keys the store could not identify.
 * - `'resumed'`: the store was resumed, and another process may have changed it while it was
 *   suspended.
 * - `'restored-from-backup'`: the store was overwritten with its copy in a backup.
 * - `'closed'`: the store was closed, so every value now reads as missing. This is the last batch
 *   a listener is given.
 */
export type WholeStoreReason = 'external-change' | 'resumed' | 'restored-from-backup' | 'closed';

interface ChangeBatchBase extends KeyValueReader {
  /**
   * The keys that changed, each once, in the order they first changed. Empty for a whole-store
   * batch, after which any key may read differently.
   */
  readonly keys: readonly string[];
  /** Whether another process made the change, or may have made one while the store was suspended. */
  readonly isExternal: boolean;
  /**
   * Whether this batch may have changed the value of `key`: it names `key`, or it is a whole-store
   * batch.
   */
  hasChangeCandidate(key: string | NamedKey): boolean;
  /**
   * Whether this batch may have changed the value of `prefix` or of any key under it: it names such
   * a key, or it is a whole-store batch. Which keys are under `prefix` is as for
   * `MMKVStore.subscribeUnder()`, and the separator is `'.'` by default.
   */
  hasChangeCandidatesUnder(prefix: string, options?: { readonly separator?: string }): boolean;
  getNumber(key: string): number | undefined;
  getBuffer(key: string): ArrayBuffer | undefined;
  getJSON<S extends StandardSchemaV1<any, any>>(
    key: string,
    options: SchemaJsonReadOptions<S>,
  ): SchemaOutput<S> | undefined;
  getJSON<T = unknown>(key: string, options?: JsonKeyOptions<T>): T | undefined;
  get<T>(key: MMKVKey<T, true, boolean>): T;
  get<T>(key: MMKVKey<T, false, boolean>): T | undefined;
}

/** One operation set or removed `keys` through this library, in this process. */
export interface LocalKeysBatch extends ChangeBatchBase {
  readonly kind: 'local-keys';
  readonly isExternal: false;
  readonly reason?: undefined;
}

/** Another process, or another copy of MMKV in this one, set or removed `keys`. */
export interface ExternalKeysBatch extends ChangeBatchBase {
  readonly kind: 'external-keys';
  readonly isExternal: true;
  readonly reason?: undefined;
}

/** Any key may read differently, and the store cannot say which. `reason` says why. */
export interface WholeStoreBatch extends ChangeBatchBase {
  readonly kind: 'whole-store';
  readonly reason: WholeStoreReason;
}

/**
 * One change to a store, told apart by its `kind`. It reads the store it came from, so it gives the
 * value a key holds when it is read.
 */
export type ChangeBatch = LocalKeysBatch | ExternalKeysBatch | WholeStoreBatch;

export interface BatchStoreAccess extends KeyReader {
  getNumber(key: string): number | undefined;
  getBuffer(key: string): ArrayBuffer | undefined;
}

/** What a batch changed, without the store it reads from. */
export type Change =
  | { readonly kind: 'local-keys' | 'external-keys'; readonly keys: readonly string[] }
  | { readonly kind: 'whole-store'; readonly reason: WholeStoreReason };

const WHOLE_STORE_REASONS = new Map<number, WholeStoreReason>([
  [MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE, 'external-change'],
  [MHKV_WHOLE_STORE_REASON_RESUMED, 'resumed'],
  [MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP, 'restored-from-backup'],
  [MHKV_WHOLE_STORE_REASON_CLOSED, 'closed'],
]);

const RAW_REASONS = new Map([...WHOLE_STORE_REASONS].map(([raw, reason]) => [reason, raw]));

function changeFromRaw(rawBatch: RawChangeBatch): Change {
  switch (rawBatch.kind) {
    case MHKV_CHANGE_LOCAL_KEYS:
      return { kind: 'local-keys', keys: rawBatch.keys };
    case MHKV_CHANGE_EXTERNAL_KEYS:
      return { kind: 'external-keys', keys: rawBatch.keys };
    default:
      // The header asks for a reason it does not know to be treated as an external change.
      return {
        kind: 'whole-store',
        reason: WHOLE_STORE_REASONS.get(rawBatch.wholeStoreReason) ?? 'external-change',
      };
  }
}

export function changeToRaw(change: Change): RawChangeBatch {
  if (change.kind === 'whole-store') {
    return {
      kind: MHKV_CHANGE_WHOLE_STORE,
      wholeStoreReason:
        RAW_REASONS.get(change.reason) ?? MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE,
      isExternal: change.reason === 'external-change' || change.reason === 'resumed',
      keys: [],
    };
  }
  const isExternal = change.kind === 'external-keys';
  return {
    kind: isExternal ? MHKV_CHANGE_EXTERNAL_KEYS : MHKV_CHANGE_LOCAL_KEYS,
    wholeStoreReason: MHKV_WHOLE_STORE_REASON_NONE,
    isExternal,
    keys: change.keys,
  };
}

/** `batch` with only the keys in `names`, or `undefined` when it cannot have changed any of them. */
export function narrowChangeBatch(
  raw: MHKVRaw,
  store: BatchStoreAccess,
  batch: ChangeBatch,
  names: ReadonlySet<string>,
): ChangeBatch | undefined {
  if (batch.kind === 'whole-store') return batch;
  const keys = batch.keys.filter((key) => names.has(key));
  if (keys.length === batch.keys.length) return batch;
  return keys.length === 0
    ? undefined
    : createChangeBatch(raw, store, changeToRaw({ kind: batch.kind, keys }));
}

export function createChangeBatch(
  raw: MHKVRaw,
  store: BatchStoreAccess,
  rawBatch: RawChangeBatch,
): ChangeBatch {
  const change = changeFromRaw(rawBatch);
  const keys = Object.freeze(change.kind === 'whole-store' ? [] : [...change.keys]);
  const known: RawChangeBatch = { ...changeToRaw(change), keys };
  return {
    kind: change.kind,
    ...(change.kind === 'whole-store' ? { reason: change.reason } : {}),
    keys,
    isExternal: known.isExternal,
    hasChangeCandidate: (key) =>
      keyNamesOf(key).some((name) => raw.mhkv_change_batch_has_change_candidate(known, name)),
    hasChangeCandidatesUnder: (prefix, options) =>
      raw.mhkv_change_batch_has_change_candidates_under(
        known,
        prefix,
        options?.separator ?? null,
      ),
    getBoolean: (key) => store.getBoolean(key),
    getInt32: (key) => store.getInt32(key),
    getUint32: (key) => store.getUint32(key),
    getInt64: (key) => store.getInt64(key),
    getUint64: (key) => store.getUint64(key),
    getFloat: (key) => store.getFloat(key),
    getDouble: (key) => store.getDouble(key),
    getNumber: (key) => store.getNumber(key),
    getString: (key) => store.getString(key),
    getBytes: (key) => store.getBytes(key),
    getBuffer: (key) => store.getBuffer(key),
    getStrings: (key) => store.getStrings(key),
    getJSON<T>(key: string, options?: AnyJsonOptions<T>): T | undefined {
      const raw = store.getString(key);
      return raw === undefined ? undefined : decodeJson<T>(key, raw, options);
    },
    get<T>(key: MMKVKey<T, boolean, boolean>) {
      return key[KEY_READ](store) as T;
    },
  } as ChangeBatch;
}
