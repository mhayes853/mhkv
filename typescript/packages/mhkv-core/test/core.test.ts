import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMHKV,
  Expiry,
  Key,
  MMKVError,
  Mode,
  MHKV_ABI_VERSION,
  type StandardSchemaV1,
  type StoreHandle,
  type SubscriptionHandle,
  type MHKVRaw,
  type ConfigurationHandle,
  type RawChangeBatch,
} from '../src/index.js';
import {
  MHKV_CHANGE_LOCAL_KEYS,
  MHKV_CHANGE_WHOLE_STORE,
  MHKV_SYNC_FAILED,
  MHKV_WHOLE_STORE_REASON_CLOSED,
  MHKV_WHOLE_STORE_REASON_NONE,
  MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP,
  MHKV_WHOLE_STORE_REASON_RESUMED,
  MHKV_WRONG_ENCRYPTION_KEY,
} from '../src/raw.js';

/** Minimal mock backend for testing mhkv-core invariants independent of native code. */
function createMockRaw(overrides?: Partial<MHKVRaw>): MHKVRaw {
  const data = new Map<string, unknown>();
  const listeners = new Set<(batch: RawChangeBatch) => void>();
  let closed = false;
  let suspended = false;
  let lockDepth = 0;
  let deferredKeys = new Set<string>();
  let logLevel = 2;

  const notifyWholeStore = (wholeStoreReason: number, isExternal: boolean) => {
    for (const l of [...listeners]) {
      l({ kind: MHKV_CHANGE_WHOLE_STORE, wholeStoreReason, isExternal, keys: [] });
    }
  };

  const notify = (keys: string[]) => {
    if (lockDepth > 0) {
      for (const k of keys) deferredKeys.add(k);
      return;
    }
    const batch: RawChangeBatch = {
      kind: MHKV_CHANGE_LOCAL_KEYS,
      wholeStoreReason: MHKV_WHOLE_STORE_REASON_NONE,
      isExternal: false,
      keys,
    };
    for (const l of [...listeners]) {
      l(batch);
    }
  };

  const mock: MHKVRaw = {
    mhkv_abi_version: () => MHKV_ABI_VERSION,
    mhkv_status_message: (s) => `status-${s}`,
    mhkv_expiry_never: () => 1n,
    mhkv_expiry_after: (sec) => BigInt(Math.max(1, Math.ceil(sec))),
    mhkv_expiry_at: (sec) => BigInt(Math.max(1, Math.ceil(sec))),

    mhkv_external_changes_notifications_only: () => 1n,
    mhkv_external_changes_polling: () => 2n,
    mhkv_external_changes_manual: () => 3n,

    mhkv_configuration_create: () => ({}) as ConfigurationHandle,
    mhkv_configuration_create_temporary: () => ({}) as ConfigurationHandle,
    mhkv_configuration_destroy: () => {},
    mhkv_configuration_set_id: () => {},
    mhkv_configuration_set_directory: () => {},
    mhkv_configuration_directory: () => '/tmp/mock-mmkv',
    mhkv_configuration_set_mode: () => {},
    mhkv_configuration_set_read_only: () => {},
    mhkv_configuration_set_encryption: () => {},
    mhkv_configuration_set_expected_capacity: () => {},
    mhkv_configuration_set_recovery: () => {},
    mhkv_configuration_set_file_protection: () => {},
    mhkv_configuration_set_compare_before_set: () => {},
    mhkv_configuration_set_item_size_limit: () => {},
    mhkv_configuration_set_default_expiry: () => {},
    mhkv_configuration_set_external_changes: () => {},

    mhkv_store_open: () => ({ status: 0, store: {} as StoreHandle }),
    mhkv_store_destroy: () => {},

    mhkv_store_set_bool: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v);
      notify([k]);
      return true;
    },
    mhkv_store_set_int32: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v | 0);
      notify([k]);
      return true;
    },
    mhkv_store_set_uint32: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v >>> 0);
      notify([k]);
      return true;
    },
    mhkv_store_set_int64: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v);
      notify([k]);
      return true;
    },
    mhkv_store_set_uint64: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v);
      notify([k]);
      return true;
    },
    mhkv_store_set_float: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, Math.fround(v));
      notify([k]);
      return true;
    },
    mhkv_store_set_double: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v);
      notify([k]);
      return true;
    },
    mhkv_store_set_string: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, v);
      notify([k]);
      return true;
    },
    mhkv_store_set_bytes: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, new Uint8Array(v));
      notify([k]);
      return true;
    },
    mhkv_store_set_strings: (_s, k, v) => {
      if (closed || suspended) return false;
      data.set(k, [...v]);
      notify([k]);
      return true;
    },

    mhkv_store_get_bool: (_s, k) => (closed || suspended ? undefined : (data.get(k) as boolean | undefined)),
    mhkv_store_get_int32: (_s, k) => (closed || suspended ? undefined : (data.get(k) as number | undefined)),
    mhkv_store_get_uint32: (_s, k) => (closed || suspended ? undefined : (data.get(k) as number | undefined)),
    mhkv_store_get_int64: (_s, k) => (closed || suspended ? undefined : (data.get(k) as bigint | undefined)),
    mhkv_store_get_uint64: (_s, k) => (closed || suspended ? undefined : (data.get(k) as bigint | undefined)),
    mhkv_store_get_float: (_s, k) => (closed || suspended ? undefined : (data.get(k) as number | undefined)),
    mhkv_store_get_double: (_s, k) => (closed || suspended ? undefined : (data.get(k) as number | undefined)),
    mhkv_store_value_size: (_s, k) => {
      if (closed || suspended || !data.has(k)) return undefined;
      const v = data.get(k);
      if (typeof v === 'string') return Buffer.byteLength(v);
      if (v instanceof Uint8Array) return v.byteLength;
      return 0;
    },
    mhkv_store_get_string: (_s, k) => (closed || suspended ? undefined : (data.get(k) as string | undefined)),
    mhkv_store_get_bytes: (_s, k) => {
      if (closed || suspended) return undefined;
      const v = data.get(k) as Uint8Array | undefined;
      return v ? new Uint8Array(v) : undefined;
    },
    mhkv_store_get_strings: (_s, k) => {
      if (closed || suspended) return undefined;
      const v = data.get(k) as string[] | undefined;
      return v ? [...v] : undefined;
    },

    mhkv_store_contains: (_s, k) => !closed && !suspended && data.has(k),
    mhkv_store_count: () => (closed || suspended ? 0 : data.size),
    mhkv_store_keys: () => (closed || suspended ? [] : [...data.keys()]),
    mhkv_store_keys_under: (_s, prefix, sep) => {
      if (closed || suspended) return [];
      const s = sep ?? '.';
      return [...data.keys()].filter((k) => k === prefix || k.startsWith(prefix + s));
    },
    mhkv_store_remove: (_s, k) => {
      if (closed || suspended) return false;
      const existed = data.delete(k);
      if (existed) notify([k]);
      return existed;
    },
    mhkv_store_remove_many: (_s, keys) => {
      if (closed || suspended) return;
      const removed: string[] = [];
      for (const k of keys) {
        if (data.delete(k)) removed.push(k);
      }
      if (removed.length > 0) notify(removed);
    },
    mhkv_store_remove_under: (_s, prefix, sep) => {
      if (closed || suspended) return;
      const s = sep ?? '.';
      const removed: string[] = [];
      for (const k of [...data.keys()]) {
        if (k === prefix || k.startsWith(prefix + s)) {
          data.delete(k);
          removed.push(k);
        }
      }
      if (removed.length > 0) notify(removed);
    },
    mhkv_store_remove_all: () => {
      if (closed || suspended) return;
      const keys = [...data.keys()];
      data.clear();
      if (keys.length > 0) notify(keys);
    },
    mhkv_store_import_all: () => 0,

    mhkv_store_with_exclusive_lock: (s, body) => body(s),
    mhkv_store_lock_exclusive: () => {
      if (closed || suspended) return false;
      lockDepth += 1;
      return true;
    },
    mhkv_store_unlock_exclusive: () => {
      if (lockDepth === 0) return false;
      lockDepth -= 1;
      if (lockDepth === 0 && deferredKeys.size > 0) {
        const keys = [...deferredKeys];
        deferredKeys = new Set();
        notify(keys);
      }
      return true;
    },

    mhkv_change_batch_has_change_candidate: (batch, key) =>
      batch.kind === MHKV_CHANGE_WHOLE_STORE || batch.keys.includes(key),
    mhkv_change_batch_has_change_candidates_under: (batch, prefix, sep) =>
      batch.kind === MHKV_CHANGE_WHOLE_STORE ||
      batch.keys.some((k) => k === prefix || k.startsWith(prefix + (sep ?? '.'))),
    mhkv_subscription_cancel: (sub) => {
      if (sub) {
        listeners.delete(sub as unknown as (batch: RawChangeBatch) => void);
      }
    },
    mhkv_store_subscribe: (_s, onChange) => {
      listeners.add(onChange);
      return onChange as unknown as SubscriptionHandle;
    },
    mhkv_store_subscribe_key: (_s, key, onChange) => {
      const wrapped = (batch: RawChangeBatch) => {
        if (batch.kind === MHKV_CHANGE_WHOLE_STORE) {
          onChange(batch);
        } else if (batch.keys.includes(key)) {
          onChange({ ...batch, keys: [key] });
        }
      };
      listeners.add(wrapped);
      return wrapped as unknown as SubscriptionHandle;
    },
    mhkv_store_subscribe_under: (_s, prefix, sep, onChange) => {
      const s = sep ?? '.';
      const wrapped = (batch: RawChangeBatch) => {
        const matched = batch.keys.filter((k) => k === prefix || k.startsWith(prefix + s));
        if (batch.kind === MHKV_CHANGE_WHOLE_STORE) {
          onChange(batch);
        } else if (matched.length > 0) {
          onChange({ ...batch, keys: matched });
        }
      };
      listeners.add(wrapped);
      return wrapped as unknown as SubscriptionHandle;
    },
    mhkv_store_check_for_external_changes: () => {},

    mhkv_store_is_suspended: () => suspended,
    mhkv_store_suspend: () => {
      suspended = true;
    },
    mhkv_store_resume: () => {
      suspended = false;
      notifyWholeStore(MHKV_WHOLE_STORE_REASON_RESUMED, true);
    },
    mhkv_store_is_closed: () => closed,
    mhkv_store_close: () => {
      if (closed) return;
      closed = true;
      notifyWholeStore(MHKV_WHOLE_STORE_REASON_CLOSED, false);
    },

    mhkv_store_byte_size: () => 4096,
    mhkv_store_used_byte_size: () => 128,
    mhkv_store_trim: () => {},
    mhkv_store_release_memory: () => {},
    mhkv_store_sync: () => 0,
    mhkv_store_is_expiry_enabled: () => false,
    mhkv_store_disable_expiry: () => 0,
    mhkv_store_rekey: () => 0,
    mhkv_store_back_up: () => 0,
    mhkv_store_restore: () => {
      notifyWholeStore(MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP, false);
      return { status: 0, restored: true };
    },

    mhkv_directory_contains_store: () => false,
    mhkv_directory_is_store_valid: () => false,
    mhkv_directory_remove_store: () => ({ status: 0, removed: false }),
    mhkv_directory_remove_all_stores: () => ({ status: 0, count: 0 }),
    mhkv_directory_back_up_store: () => ({ status: 0, backedUp: false }),
    mhkv_directory_back_up_all_stores: () => ({ status: 0, count: 0 }),
    mhkv_directory_restore_store: () => ({ status: 0, restored: false }),
    mhkv_directory_restore_all_stores: () => ({ status: 0, count: 0 }),

    mhkv_log_minimum_level: () => logLevel,
    mhkv_log_set_minimum_level: (l) => {
      logLevel = l;
    },
    mhkv_log_set_handler: () => {},
    mhkv_subscribe_to_integrity_failures: () => ({}) as SubscriptionHandle,
    ...overrides,
  };

  return mock;
}

test('createMHKV rejects ABI version mismatch', () => {
  const badRaw = createMockRaw({ mhkv_abi_version: () => MHKV_ABI_VERSION + 99 });
  assert.throws(() => createMHKV(badRaw), /ABI version mismatch/);
});

test('typed keys, JSON convenience keys, Standard Schema, and custom coded keys', () => {
  const client = createMHKV(createMockRaw());
  const store = client.open({ directory: '/tmp/test', mode: Mode.SINGLE_PROCESS });

  const nameKey = Key.string('name');
  const volKey = Key.double('volume', { default: 0.5 });
  const bigKey = Key.int64('big', { default: 0n });

  assert.equal(store.get(nameKey), undefined);
  assert.equal(store.get(volKey), 0.5);
  assert.equal(store.get(bigKey), 0n);

  assert.equal(store.set(nameKey, 'blob'), true);
  assert.equal(store.set(volKey, 0.9), true);
  assert.equal(store.set(bigKey, 9007199254740993n), true);

  assert.equal(store.get(nameKey), 'blob');
  assert.equal(store.get(volKey), 0.9);
  assert.equal(store.get(bigKey), 9007199254740993n);

  // Untyped set rejects bigint to avoid int64/uint64 ambiguity.
  assert.throws(() => store.set('bad', 12n as never), TypeError);

  // JSON convenience key with Standard Schema validator.
  type Settings = { fontSize: number; theme: 'light' | 'dark' };
  const settingsSchema: StandardSchemaV1<Settings> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        if (
          typeof value === 'object' &&
          value !== null &&
          typeof (value as Settings).fontSize === 'number' &&
          ((value as Settings).theme === 'light' || (value as Settings).theme === 'dark')
        ) {
          return { value: value as Settings };
        }
        return { issues: [{ message: 'expected Settings object' }] };
      },
    },
  };

  const settingsKey = Key.json('settings', {
    schema: settingsSchema,
    default: { fontSize: 14, theme: 'light' },
  });

  assert.deepEqual(store.get(settingsKey), { fontSize: 14, theme: 'light' });
  store.set(settingsKey, { fontSize: 18, theme: 'dark' });
  assert.deepEqual(store.get(settingsKey), { fontSize: 18, theme: 'dark' });

  // Corrupt stored JSON still throws instead of silently returning default.
  store.setString('settings', JSON.stringify({ fontSize: 'bad', theme: 'nope' }));
  assert.throws(() => store.get(settingsKey), /Schema validation failed/);

  // One-off getJSON / setJSON.
  store.setJSON('oneoff', { a: 1, b: [2, 3] }, { expiry: Expiry.after(10) });
  assert.deepEqual(store.getJSON('oneoff'), { a: 1, b: [2, 3] });

  // Custom binary codec.
  const pairKey = Key.coded('pair', {
    storage: 'bytes',
    encode: ([a, b]: [number, number]) => new Uint8Array([a, b]),
    decode: (bytes) => [bytes[0] ?? 0, bytes[1] ?? 0] as [number, number],
  });
  store.set(pairKey, [7, 42]);
  assert.deepEqual(store.get(pairKey), [7, 42]);
});

test('withExclusiveLock guards against close, suspend, async callbacks, and unlock mismatch', () => {
  const client = createMHKV(createMockRaw());
  const store = client.open({ directory: '/tmp/test', mode: Mode.SINGLE_PROCESS });

  // Forbid close() and suspend() inside lock.
  assert.throws(
    () =>
      store.withExclusiveLock((s) => {
        s.close();
      }),
    (err: unknown) => err instanceof MMKVError && err.code === 'invalid-argument',
  );
  assert.throws(
    () =>
      store.withExclusiveLock((s) => {
        s.suspend();
      }),
    (err: unknown) => err instanceof MMKVError && err.code === 'invalid-argument',
  );

  // Reject Promise returned at runtime.
  assert.throws(
    () => store.withExclusiveLock((async () => 42) as never),
    /must be synchronous/,
  );

  // Suspended/closed store returns { locked: false } and skips body.
  store.suspend();
  let ran = false;
  const suspendedRes = store.withExclusiveLock(() => {
    ran = true;
    return 1;
  });
  assert.deepEqual(suspendedRes, { locked: false });
  assert.equal(ran, false);

  // Unlock returning false after lock succeeded must report an error.
  const badUnlockClient = createMHKV(
    createMockRaw({ mhkv_store_unlock_exclusive: () => false }),
  );
  const badStore = badUnlockClient.open({ directory: '/tmp/test2', mode: Mode.SINGLE_PROCESS });
  assert.throws(() => badStore.withExclusiveLock(() => 'ok'), /unlock_exclusive returned false/);
});

test('changes() coalesces backpressure and ends on store close', async () => {
  const client = createMHKV(createMockRaw());
  const store = client.open({ directory: '/tmp/test', mode: Mode.SINGLE_PROCESS });

  const iter = store.changes()[Symbol.asyncIterator]();
  store.setString('a', '1');
  store.setString('b', '2');
  store.setString('a', '3');

  const first = await iter.next();
  assert.equal(first.done, false);
  assert.deepEqual([...first.value.keys].sort(), ['a', 'b']);

  store.close();
  const closing = await iter.next();
  assert.equal(closing.done, false);
  assert.deepEqual(closing.value.keys, []);
  assert.equal(closing.value.isExternal, false);

  const ended = await iter.next();
  assert.equal(ended.done, true);
});

test('changes() yields no keys once a batch that may have changed any key is merged in', async () => {
  const client = createMHKV(createMockRaw());
  const store = client.open({ directory: '/tmp/test', mode: Mode.SINGLE_PROCESS });
  const iter = store.changes()[Symbol.asyncIterator]();

  store.setString('a', '1');
  store.restore('/tmp/backup');
  store.setString('b', '2');
  const merged = await iter.next();
  assert.deepEqual(merged.value.keys, []);
  assert.equal(merged.value.isExternal, false);

  // The next batch starts afresh and names its keys again.
  store.setString('c', '3');
  assert.deepEqual((await iter.next()).value.keys, ['c']);
  store.close();
});

test('sync() and integrity failures map the statuses and kinds of version 3', () => {
  let status: number = MHKV_SYNC_FAILED;
  const client = createMHKV(
    createMockRaw({
      mhkv_store_sync: () => status,
      mhkv_store_open: () => ({ status: MHKV_WRONG_ENCRYPTION_KEY, store: null }),
      mhkv_subscribe_to_integrity_failures: (onFailure) => {
        for (const kind of [0, 1, 2]) onFailure('id', kind);
        return {} as SubscriptionHandle;
      },
    }),
  );
  assert.throws(
    () => client.open({ directory: '/tmp/test', mode: Mode.SINGLE_PROCESS }),
    (err: unknown) => err instanceof MMKVError && err.code === 'wrong-encryption-key',
  );

  const store = createMHKV(createMockRaw({ mhkv_store_sync: () => status })).open({
    directory: '/tmp/test',
    mode: Mode.SINGLE_PROCESS,
  });
  assert.throws(
    () => store.sync(),
    (err: unknown) => err instanceof MMKVError && err.code === 'sync-failed',
  );
  status = 0;
  store.sync();

  const kinds: string[] = [];
  client.subscribeToIntegrityFailures((f) => kinds.push(f.kind));
  assert.deepEqual(kinds, ['checksum', 'file-length', 'wrong-encryption-key']);
});

test('createMMKV respects backend defaultDirectory and react-native-mmkv surface', () => {
  const clientWithDefault = createMHKV(createMockRaw(), {
    defaultDirectory: () => '/app/files/mmkv',
  });
  const s = clientWithDefault.createMMKV();
  assert.equal(s.id, 'mmkv.default');
  assert.equal(s.directory, '/app/files/mmkv');
  s.set('k', 'v');
  assert.equal(s.getString('k'), 'v');
  assert.deepEqual(s.getAllKeys(), ['k']);

  const clientWithoutDefault = createMHKV(createMockRaw());
  assert.throws(
    () => clientWithoutDefault.createMMKV(),
    (err: unknown) => err instanceof MMKVError && err.code === 'invalid-argument',
  );
});
