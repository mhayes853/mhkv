import { expect, onTestFinished, test, vi } from 'vitest';
import { codingError } from '../../../test-support/coding-error.js';
import { rawWith } from '../../../test-support/raw.js';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import {
  createMHKV,
  createValueKey,
  Expiry,
  Key,
  Mode,
  MHKV_ABI_VERSION,
  SchemaValidationError,
  type LogMessage,
  type MMKVKey,
  type PlainKey,
  type StandardSchemaV1,
  type ChangeBatch,
  type OpenOptions,
  type SubscriptionHandle,
  type RawChangeBatch,
} from '../src/index.js';
import {
  MHKV_CHANGE_EXTERNAL_KEYS,
  MHKV_CHANGE_LOCAL_KEYS,
  MHKV_CHANGE_WHOLE_STORE,
  MHKV_INTEGRITY_FAILURE_FILE_LENGTH,
  MHKV_SYNC_FAILED,
  MHKV_WHOLE_STORE_REASON_CLOSED,
  MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE,
  MHKV_WHOLE_STORE_REASON_NONE,
  MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP,
  MHKV_WHOLE_STORE_REASON_RESUMED,
  type MHKVRaw,
} from '../src/raw.js';

test('createMHKV rejects a backend of another version, or one that lacks a function', () => {
  expect(() => createMHKV({} as never)).toThrow(/does not expose mhkv_abi_version/);
  expect(() => createMHKV(rawWith({ mhkv_abi_version: () => MHKV_ABI_VERSION + 99 }))).toThrow(
    /ABI version mismatch/,
  );
  expect(() => createMHKV(rawWith({ mhkv_store_sync: undefined }))).toThrow(
    /missing required raw function "mhkv_store_sync"/,
  );
});

test('TypeScript diagnostics share a backend’s native handler and minimum level', () => {
  const setHandler = vi.fn<MHKVRaw['mhkv_log_set_handler']>();
  const raw = rawWith({ mhkv_log_set_handler: setHandler });
  const { log } = createMHKV(raw);
  using store = createMHKV(raw).openTemporary();
  const previous = log.minimumLevel;
  onTestFinished(() => {
    log.minimumLevel = previous;
  });
  const messages: LogMessage[] = [];
  log.setHandler((message) => messages.push(message));
  const native = setHandler.mock.calls[0]![0]!;
  native({ level: 3, text: 'native', file: 'file', functionName: 'fn', line: 7 });
  store.log.write('info', 'adapter', 'filtered');
  store.log.write('warning', 'adapter', 'rejected', 'save');
  log.minimumLevel = 'none';
  store.log.write('error', 'adapter', 'muted');
  expect(messages).toStrictEqual([
    { level: 'error', text: 'native', file: 'file', functionName: 'fn', line: 7 },
    { level: 'warning', text: 'rejected', file: 'adapter', functionName: 'save', line: 0 },
  ]);

  log.minimumLevel = 'warning';
  log.setHandler(() => {
    throw new Error('logger unavailable');
  });
  expect(() => store.log.write('error', 'adapter', 'lost')).not.toThrow();

  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  log.setHandler(null);
  expect(setHandler).toHaveBeenLastCalledWith(null);
  log.minimumLevel = 'info';
  store.log.write('info', 'adapter', 'visible');
  expect(info).toHaveBeenCalledWith('[adapter] visible');
});

test('typed keys, JSON convenience keys, Standard Schema, and custom coded keys', () => {
  using store = createMHKV(rawWith()).openTemporary();

  const nameKey = Key.string('name');
  const volKey = Key.double('volume', { default: 0.5 });
  const bigKey = Key.int64('big', { default: 0n });

  expect(store.get(nameKey)).toBeUndefined();
  expect(store.get(volKey)).toBe(0.5);
  expect(store.get(bigKey)).toBe(0n);

  expect(store.set(nameKey, 'blob')).toBe(true);
  expect(store.set(volKey, 0.9)).toBe(true);
  expect(store.set(bigKey, 9007199254740993n)).toBe(true);

  expect(store.get(nameKey)).toBe('blob');
  expect(store.get(volKey)).toBe(0.9);
  expect(store.get(bigKey)).toBe(9007199254740993n);

  // Untyped set rejects bigint to avoid int64/uint64 ambiguity.
  expect(() => store.set('bad', 12n as never)).toThrow(TypeError);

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

  expect(store.get(settingsKey)).toStrictEqual({ fontSize: 14, theme: 'light' });
  store.set(settingsKey, { fontSize: 18, theme: 'dark' });
  expect(store.get(settingsKey)).toStrictEqual({ fontSize: 18, theme: 'dark' });

  // Corrupt stored JSON still throws instead of silently returning default.
  store.setString('settings', JSON.stringify({ fontSize: 'bad', theme: 'nope' }));
  expect(() => store.get(settingsKey)).toThrow(/Schema validation failed/);

  // One-off getJSON / setJSON.
  store.setJSON('oneoff', { a: 1, b: [2, 3] }, { expiry: Expiry.after(10) });
  expect(store.getJSON('oneoff')).toStrictEqual({ a: 1, b: [2, 3] });

  // Custom binary codec.
  const pairKey = Key.coded(Key.bytes('pair'), {
    encode: ([a, b]: [number, number]) => new Uint8Array([a, b]),
    decode: (bytes) => [bytes[0] ?? 0, bytes[1] ?? 0] as [number, number],
  });
  store.set(pairKey, [7, 42]);
  expect(store.get(pairKey)).toStrictEqual([7, 42]);
});

/** A schema of two types, which stands in for a library's. */
function schemaOf<Input, Output = Input>(
  validate: (value: unknown) => Output | undefined,
): StandardSchemaV1<Input, Output> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        const output = validate(value);
        return output === undefined ? { issues: [{ message: 'not valid' }] } : { value: output };
      },
    },
  };
}

const aboveZero = (value: unknown) =>
  typeof value === 'number' && value > 0 ? value : undefined;

test('a schema key turns an invalid value away before it is stored', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const count = Key.json('count', {
    schema: schemaOf<number>(aboveZero),
  });

  expect(store.set(count, 3)).toBe(true);
  expect(() => store.set(count, -1)).toThrow(
    codingError({ key: 'count', operation: 'encode', cause: expect.any(SchemaValidationError) }),
  );
  // JSON has no NaN or Infinity, so the schema is given what a read would find.
  expect(() => store.set(count, Infinity)).toThrow(codingError());
  expect(store.get(count)).toBe(3);

  // An update that fails gives up the lock and leaves the value.
  expect(() => store.update(count, () => -1)).toThrow(codingError());
  expect(store.update(count, (c) => (c ?? 0) + 1)).toBe(true);
  expect(store.get(count)).toBe(4);

  store.setString('count', '-1');
  expect(() => store.get(count)).toThrow(codingError({ operation: 'decode' }));
  store.setString('count', '{');
  expect(() => store.get(count)).toThrow(codingError({ cause: expect.any(SyntaxError) }));
  expect(() => store.getJSON('count')).toThrow(codingError({ key: 'count' }));
  expect(() => store.setJSON('count', undefined)).toThrow(codingError({ operation: 'encode' }));
});

test('listeners are given the values and the failures of a coded key', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const count = Key.json('count', { schema: schemaOf<number>(aboveZero), default: 1 });
  const heard: unknown[] = [];
  using _sub = store.subscribeValue(count, (result) => heard.push(result));
  store.set(count, 2);
  store.setString('count', '"no"');
  expect(heard).toStrictEqual([
    { ok: true, value: 1 },
    { ok: true, value: 2 },
    { ok: false, error: codingError({ operation: 'decode' }) },
  ]);
});

test('a schema key encodes an output that is not an input', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const dateSchema = schemaOf<string, Date>((v) =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : undefined,
  );
  const at = Key.json('at', { schema: dateSchema, encode: (date) => date.toISOString() });

  expect(store.set(at, new Date(5))).toBe(true);
  expect(store.getString('at')).toBe('"1970-01-01T00:00:00.005Z"');
  expect(store.get(at)).toStrictEqual(new Date(5));

  // @ts-expect-error A Date is not what the schema reads, so `encode` is required.
  Key.json('at', { schema: dateSchema });
  // @ts-expect-error JSON cannot hold what the schema reads.
  Key.json('at', { schema: schemaOf<{ at: Date }>(() => undefined) });
  // @ts-expect-error The default is an output.
  Key.json('at', { schema: dateSchema, encode: (date) => date.toISOString(), default: 'now' });

  // An interface, an optional property and an unknown one are all JSON.
  interface Profile {
    readonly name: string;
    readonly nickname?: string;
    readonly links: readonly Profile[];
    readonly extra?: unknown;
  }
  const profile = Key.json('profile', {
    schema: schemaOf<Profile>((v) => v as Profile),
    default: { name: 'blob', links: [] },
  });
  expect(store.get(profile).name).toBe('blob');

  const asynchronous: StandardSchemaV1<number> = {
    '~standard': { version: 1, vendor: 'test', validate: async (v) => ({ value: v as number }) },
  };
  expect(() => store.set(Key.json('n', { schema: asynchronous }), 1)).toThrow(/asynchronous/);
  expect(store.contains('n')).toBe(false);
});

test('Key.json and Key.coded turn other types into ones a store holds', () => {
  using store = createMHKV(rawWith()).openTemporary();

  const tags = Key.json('tags', {
    encode: (set: Set<string>) => [...set],
    decode: (json) => new Set(json as string[]),
    default: new Set<string>(),
  });
  expect(store.update(tags, (set) => new Set([...set, 'a']))).toBe(true);
  expect(store.getString('tags')).toBe('["a"]');
  expect(store.get(tags)).toStrictEqual(new Set(['a']));

  const createdAt = Key.coded(Key.double('createdAt'), {
    encode: (date: Date) => date.getTime(),
    decode: (ms) => new Date(ms),
  });
  expect(store.set(createdAt, new Date(5))).toBe(true);
  expect(store.getDouble('createdAt')).toBe(5);
  expect(store.get(createdAt)).toStrictEqual(new Date(5));

  // A name alone stores a string as it is, without JSON's quotes.
  const url = Key.coded('url', { encode: (u: URL) => u.href, decode: (href) => new URL(href) });
  expect(store.set(url, new URL('https://example.com/'))).toBe(true);
  expect(store.getString('url')).toBe('https://example.com/');
  store.setString('url', 'nope');
  expect(() => store.get(url)).toThrow(codingError({ operation: 'decode' }));

  // @ts-expect-error A key with a default would hide a missing value from the coding.
  Key.coded(Key.double('d', { default: 1 }), { encode: (n: number) => n, decode: (n) => n });
});

test('nothing is stored that a coding could not read again', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const finite = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError('not finite');
    return value;
  };

  // JSON has no Infinity, so a read would be given `null`.
  const json = Key.json('json', { encode: (n: number) => n, decode: finite });
  const plain = Key.coded(Key.double('plain'), { encode: (n: number) => n, decode: finite });
  for (const key of [json, plain]) {
    expect(store.set(key, 1)).toBe(true);
    expect(() => store.set(key, Infinity)).toThrow(
      codingError({ key: key.name, operation: 'encode', cause: expect.any(RangeError) }),
    );
    expect(store.get(key)).toBe(1);
  }
});

test('a coded key turns away an integer that its type cannot hold', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const check = <T>(plain: PlainKey<T>, held: T, outside: readonly T[]): void => {
    const key = Key.coded<T, T>(plain, { encode: (value) => value, decode: (stored) => stored });
    expect(store.set(key, held)).toBe(true);
    for (const value of outside) {
      expect(() => store.set(key, value)).toThrow(
        codingError({ key: plain.name, cause: expect.any(RangeError) }),
      );
    }
    expect(store.get(key)).toBe(held);
  };
  check(Key.int32('i32'), -(2 ** 31), [2 ** 31, 1.5, NaN]);
  check(Key.uint32('u32'), 2 ** 32 - 1, [2 ** 32, -1]);
  check(Key.int64('i64'), -(2n ** 63n), [2n ** 63n]);
  check(Key.uint64('u64'), 2n ** 64n - 1n, [2n ** 64n, -1n]);
});

test('createValueKey stores JSON under a name, and the type of a plain key', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const iso = {
    encode: (date: Date) => date.toISOString(),
    decode: (text: string) => new Date(text),
  };
  const json = createValueKey('json', iso);
  const plain = createValueKey(Key.string('plain'), { ...iso, default: new Date(0) });
  json satisfies MMKVKey<Date, false, true>;
  plain satisfies MMKVKey<Date, true, true>;

  expect(store.get(json)).toBeUndefined();
  expect(store.get(plain)).toStrictEqual(new Date(0));
  store.set(json, new Date(5));
  store.set(plain, new Date(5));
  expect(store.getString('json')).toBe('"1970-01-01T00:00:00.005Z"');
  expect(store.getString('plain')).toBe('1970-01-01T00:00:00.005Z');
  expect(store.get(json)).toStrictEqual(new Date(5));
  expect(store.get(plain)).toStrictEqual(new Date(5));

  // @ts-expect-error A string cannot be stored as a number.
  createValueKey(Key.double('n'), iso);
  // @ts-expect-error JSON does not hold a bigint.
  createValueKey('n', { encode: (n: string) => BigInt(n), decode: (n: bigint) => String(n) });
});

test('withExclusiveLock guards against close, suspend, async callbacks, and unlock mismatch', () => {
  using store = createMHKV(rawWith()).openTemporary({ mode: Mode.MULTI_PROCESS });

  // Forbid close() and suspend() inside lock.
  expect(() =>
    store.withExclusiveLock((s) => {
      s.close();
    }),
  ).toThrow(expect.objectContaining({ code: 'invalid-argument' }));
  expect(() =>
    store.withExclusiveLock((s) => {
      s.suspend();
    }),
  ).toThrow(expect.objectContaining({ code: 'invalid-argument' }));

  // Reject Promise returned at runtime.
  expect(() => store.withExclusiveLock((async () => 42) as never)).toThrow(/must be synchronous/);

  // Suspended/closed store returns { locked: false } and skips body.
  store.suspend();
  let ran = false;
  const suspendedRes = store.withExclusiveLock(() => {
    ran = true;
    return 1;
  });
  expect(suspendedRes).toStrictEqual({ locked: false });
  expect(ran).toBe(false);

  // Unlock returning false after lock succeeded must report an error.
  const raw = rawWith();
  using badStore = createMHKV({
    ...raw,
    mhkv_store_unlock_exclusive: (handle) => !raw.mhkv_store_unlock_exclusive(handle),
  }).openTemporary();
  expect(() => badStore.withExclusiveLock(() => 'ok')).toThrow(/unlock_exclusive returned false/);
});

/** A store whose changes the test makes up, and the function that reports one. */
function openScripted(isClosed = () => false) {
  let report: ((batch: RawChangeBatch) => void) | undefined;
  const store = createMHKV(
    rawWith({
      mhkv_store_is_closed: isClosed,
      mhkv_store_subscribe: (_s, onChange) => {
        report = onChange;
        return {} as SubscriptionHandle;
      },
      mhkv_subscription_cancel: () => {},
    }),
  ).openTemporary();
  const batch = (kind: number, keys: string[], wholeStoreReason: number, isExternal: boolean) =>
    report!({ kind, keys, wholeStoreReason, isExternal });
  return {
    store,
    local: (...keys: string[]) =>
      batch(MHKV_CHANGE_LOCAL_KEYS, keys, MHKV_WHOLE_STORE_REASON_NONE, false),
    external: (...keys: string[]) =>
      batch(MHKV_CHANGE_EXTERNAL_KEYS, keys, MHKV_WHOLE_STORE_REASON_NONE, true),
    wholeStore: (reason: number) => batch(MHKV_CHANGE_WHOLE_STORE, [], reason, reason <= 1),
  };
}

/** What a batch says changed, as one value to compare. */
const summary = (batch: ChangeBatch): string =>
  batch.kind === 'whole-store'
    ? batch.reason
    : `${batch.isExternal ? 'external' : 'local'}:${batch.keys.join(',')}`;

test('a batch has a kind, a reason, and change candidates', () => {
  const { store, local, external, wholeStore } = openScripted();
  const heard: ChangeBatch[] = [];
  store.subscribe((batch) => heard.push(batch));

  local('user.name', 'other');
  external('user/name');
  const reasons = [
    MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE,
    MHKV_WHOLE_STORE_REASON_RESUMED,
    MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP,
    MHKV_WHOLE_STORE_REASON_CLOSED,
    99, // One that a later version of the library may add.
  ];
  reasons.forEach(wholeStore);

  expect(heard.map(({ kind, reason, keys, isExternal }) => ({ kind, reason, keys, isExternal }))).toStrictEqual([
      { kind: 'local-keys', reason: undefined, keys: ['user.name', 'other'], isExternal: false },
      { kind: 'external-keys', reason: undefined, keys: ['user/name'], isExternal: true },
      { kind: 'whole-store', reason: 'external-change', keys: [], isExternal: true },
      { kind: 'whole-store', reason: 'resumed', keys: [], isExternal: true },
      { kind: 'whole-store', reason: 'restored-from-backup', keys: [], isExternal: false },
      { kind: 'whole-store', reason: 'closed', keys: [], isExternal: false },
      { kind: 'whole-store', reason: 'external-change', keys: [], isExternal: true },
    ]);

  const [mine, theirs, whole] = heard as [ChangeBatch, ChangeBatch, ChangeBatch];
  expect(mine.hasChangeCandidate('user.name')).toBe(true);
  expect(mine.hasChangeCandidate(Key.string('user.name'))).toBe(true);
  expect(mine.hasChangeCandidate('user')).toBe(false);
  expect(mine.hasChangeCandidatesUnder('user')).toBe(true);
  expect(mine.hasChangeCandidatesUnder('user', { separator: '/' })).toBe(false);
  expect(theirs.hasChangeCandidatesUnder('user', { separator: '/' })).toBe(true);
  expect(whole.hasChangeCandidate('anything')).toBe(true);
  expect(whole.hasChangeCandidatesUnder('anything')).toBe(true);
});

test('changes() merges waiting batches by kind, in the order the first of each came', async () => {
  const { store, local, external, wholeStore } = openScripted();
  const iter = store.changes()[Symbol.asyncIterator]();
  const take = async (count: number) => {
    const batches: string[] = [];
    for (let i = 0; i < count; i++) batches.push(summary((await iter.next()).value));
    return batches;
  };

  external('x');
  local('b', 'a');
  external('y', 'x');
  local('a', 'c');
  expect(await take(2)).toStrictEqual(['external:x,y', 'local:b,a,c']);

  // A whole-store change replaces the external keys before it and covers those after it. Local
  // keys are always delivered, and each reason waits once.
  external('x');
  local('a');
  wholeStore(MHKV_WHOLE_STORE_REASON_RESUMED);
  external('y');
  wholeStore(MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP);
  wholeStore(MHKV_WHOLE_STORE_REASON_RESUMED);
  local('b');
  expect(await take(3)).toStrictEqual(['local:a,b', 'resumed', 'restored-from-backup']);

  // Nothing of what was delivered is left to merge with.
  external('x');
  expect(await take(1)).toStrictEqual(['external:x']);
  local('a');
  expect(await take(1)).toStrictEqual(['local:a']);

  // A batch that is taken is no longer merged with, while the others that wait still are.
  local('a');
  external('x');
  expect(await take(1)).toStrictEqual(['local:a']);
  local('b');
  external('z');
  expect(await take(2)).toStrictEqual(['external:x,z', 'local:b']);
  await iter.return!();
});

test('changes() delivers all that waits, and the close last, once the store is closed', async () => {
  let closed = false;
  const { store, local, external, wholeStore } = openScripted(() => closed);
  const iter = store.changes()[Symbol.asyncIterator]();

  // Another thread can close the store before a batch it caused earlier is delivered here.
  closed = true;
  local('a');
  external('x');
  wholeStore(MHKV_WHOLE_STORE_REASON_CLOSED);

  expect(summary((await iter.next()).value)).toBe('local:a');
  expect(summary((await iter.next()).value)).toBe('closed');
  expect((await iter.next()).done).toBe(true);
});

test('externalChanges and compaction reach the configuration', () => {
  const calls: string[] = [];
  const client = createMHKV(
    rawWith({
      mhkv_external_changes_notifications_only: () => 1n,
      mhkv_external_changes_manual: () => 3n,
      mhkv_external_changes_polling: (seconds, notifications) => {
        calls.push(`polling ${seconds} ${notifications}`);
        return 2n;
      },
      mhkv_configuration_set_external_changes: (_c, value) => calls.push(`external ${value}`),
      mhkv_configuration_set_change_transport: (_c, seconds, send) => {
        calls.push(`transport ${seconds}`);
        send(Uint8Array.of(7));
      },
      mhkv_configuration_set_opportunistic_compaction: (_c, seconds) =>
        calls.push(`compact ${seconds}`),
    }),
  );
  const callsFor = (options: Pick<OpenOptions, 'externalChanges' | 'compaction'>): string[] => {
    calls.length = 0;
    client.openTemporary(options).close();
    return [...calls];
  };

  expect(callsFor({})).toStrictEqual([]);
  expect(callsFor({ externalChanges: 'default' })).toStrictEqual(['external 0']);
  expect(callsFor({ externalChanges: 'notifications-only' })).toStrictEqual(['external 1']);
  expect(callsFor({ externalChanges: 'manual' })).toStrictEqual(['external 3']);
  expect(callsFor({ externalChanges: { pollingEveryMs: 100 } })).toStrictEqual([
    'polling 0.1 true',
    'external 2',
  ]);
  expect(callsFor({ externalChanges: { pollingEveryMs: 50, notifications: false } })).toStrictEqual([
    'polling 0.05 false',
    'external 2',
  ]);

  const transport = {
    send: (message: Uint8Array) => void calls.push(`sent ${message}`),
    receive: () => () => {},
  };
  const transportCalls = (pollingEveryMs?: number) =>
    callsFor({ externalChanges: { transport, pollingEveryMs } });
  expect(transportCalls()).toStrictEqual(['transport 0', 'sent 7']);
  expect(transportCalls(250)).toStrictEqual(['transport 0.25', 'sent 7']);
  expect(transportCalls(0)).toStrictEqual(['transport NaN', 'sent 7']);

  expect(callsFor({ compaction: 'on-demand' })).toStrictEqual([]);
  expect(callsFor({ compaction: 'opportunistic' })).toStrictEqual(['compact 0.5']);
  expect(callsFor({ compaction: { opportunisticAfterMs: 20 } })).toStrictEqual(['compact 0.02']);
});

test('sync() and integrity failures report what other tests cannot cause', () => {
  using store = createMHKV(rawWith({ mhkv_store_sync: () => MHKV_SYNC_FAILED })).openTemporary();
  expect(() => store.sync()).toThrow(expect.objectContaining({ code: 'sync-failed' }));

  const failures: unknown[] = [];
  const client = createMHKV(
    rawWith({
      mhkv_subscribe_to_integrity_failures: (onFailure) => {
        onFailure('id', MHKV_INTEGRITY_FAILURE_FILE_LENGTH);
        return {} as SubscriptionHandle;
      },
    }),
  );
  client.subscribeToIntegrityFailures((failure) => failures.push(failure));
  expect(failures).toStrictEqual([{ id: 'id', kind: 'file-length' }]);
});

test('createMMKV opens the default store in the default directory of the backend', () => {
  const directory = temporaryDirectory();
  using store = createMHKV(rawWith(), { defaultDirectory: () => directory }).createMMKV();
  expect(store.id).toBe('mmkv.default');
  expect(store.directory).toBe(directory);

  expect(() => createMHKV(rawWith()).createMMKV()).toThrow(
    expect.objectContaining({ code: 'invalid-argument' }),
  );
});

test('a throwing initial listener is detached and never retried as a decode failure', () => {
  using store = createMHKV(rawWith()).openTemporary();
  const key = Key.json<number>('count');
  const listener = vi.fn(() => {
    throw new Error('listener failed');
  });
  expect(() => store.subscribeValue(key, listener)).toThrow('listener failed');
  store.set(key, 3);
  expect(listener).toHaveBeenCalledOnce();
});
