import { Data, Effect, Option, Schema, Stream, type Scope } from 'effect';
import {
  Key,
  KeyCodingError,
  MMKVError,
  type ChangeBatch,
  type KeyTarget,
  type MHKVClient,
  type MMKVKey,
  type MMKVStatus,
  type MMKVStore,
  type OpenOptions,
  type PlainKey,
  type StorableValue,
  type WriteOptions,
} from 'mhkv-core';

export {
  schemaFields,
  type SchemaFieldKeys,
  type SchemaFieldsOptions,
  type SchemaFieldStorage,
} from './fields.js';

// MARK: - Keys

/** A schema that needs no services, since a key reads and writes on its own. */
export type KeySchema = Schema.ConstraintCodec<unknown, unknown, never, never>;

/**
 * A key whose values an Effect schema decodes and encodes.
 *
 * With a name as its `target` it stores JSON, in the form `Schema.toCodecJson` derives, so a `Date`,
 * a `Map` or a class needs nothing more. With a plain key, such as `Key.string('theme')`, it stores
 * the schema's encoded form in that key's type.
 *
 * It is a key like any other, and does not need Effect to be read, such as by `useMMKVKey`. The
 * schema has to decode and encode synchronously.
 */
export function schemaKey<S extends KeySchema>(
  target: string | KeyTarget<S['Encoded']>,
  schema: S,
  options: { readonly default: S['Type'] },
): MMKVKey<S['Type'], true, true>;
export function schemaKey<S extends KeySchema>(
  target: string | KeyTarget<S['Encoded']>,
  schema: S,
): MMKVKey<S['Type'], false, true>;
export function schemaKey(
  target: string | PlainKey<any>,
  schema: KeySchema,
  options?: { readonly default: unknown },
): MMKVKey<any, any, true> {
  const stored: KeySchema = typeof target === 'string' ? Schema.toCodecJson(schema) : schema;
  const coding = {
    ...options,
    encode: Schema.encodeUnknownSync(stored),
    decode: Schema.decodeUnknownSync(stored),
  };
  return typeof target === 'string' ? Key.json(target, coding) : Key.coded(target, coding);
}

// MARK: - Errors

/** A store could not be opened. `code` is that of the `MMKVError` in `cause`. */
export class OpenError extends Data.TaggedError('MhkvOpenError')<{
  readonly code: MMKVStatus;
  readonly message: string;
  readonly cause: MMKVError;
}> {}

/**
 * A store turned a write away: it is closed, suspended or read-only, or the key is empty, the value
 * too large, or the expiry not valid.
 */
export class WriteRejected extends Data.TaggedError('MhkvWriteRejected')<{
  readonly key: string;
  readonly message: string;
}> {}

/** A value could not be encoded or decoded. `cause` is what was thrown, such as a `SchemaError`. */
export class CodingError extends Data.TaggedError('MhkvCodingError')<{
  readonly key: string;
  readonly operation: 'encode' | 'decode';
  readonly message: string;
  readonly cause: unknown;
}> {}

/** An exclusive lock was not taken, because the store is closed or suspended. */
export class LockUnavailable extends Data.TaggedError('MhkvLockUnavailable')<{
  readonly message: string;
}> {}

/** How using a key can fail: only a key with a coding can fail to code its value. */
export type CodingFailure<Coded extends boolean> = [Coded] extends [false] ? never : CodingError;

// Anything else that is thrown is a defect.
function codingError(error: unknown): CodingError {
  if (!(error instanceof KeyCodingError)) throw error;
  const { key, operation, message, cause } = error;
  return new CodingError({ key, operation, message, cause });
}

const attempt = <A>(body: () => A): Effect.Effect<A, CodingError> =>
  Effect.try({ try: body, catch: codingError });

const accepted = (key: string, write: () => boolean): Effect.Effect<void, WriteRejected | CodingError> =>
  Effect.flatMap(attempt(write), (wasWritten) =>
    wasWritten
      ? Effect.void
      : Effect.fail(new WriteRejected({ key, message: `The store turned a write of "${key}" away` })),
  );

// MARK: - Stores

/**
 * The value of a key as `update` gives and takes it. One conditional type in place of two overloads,
 * since TypeScript would type `() => Option.some({ … })` by the first overload and keep that type for
 * the second.
 */
export type Present<T, HasDefault extends boolean> = [HasDefault] extends [true]
  ? T
  : [HasDefault] extends [false]
    ? Option.Option<T>
    : never;

/**
 * A store whose operations are effects. A missing key is an `Option`, unless the key has a default,
 * and a write that the store turns away fails.
 */
export interface EffectStore {
  /** The store itself, for what has no effect of its own here. */
  readonly store: MMKVStore;

  get<T, Coded extends boolean>(key: MMKVKey<T, true, Coded>): Effect.Effect<T, CodingFailure<Coded>>;
  get<T, Coded extends boolean>(
    key: MMKVKey<T, false, Coded>,
  ): Effect.Effect<Option.Option<T>, CodingFailure<Coded>>;

  set<T, Coded extends boolean>(
    key: MMKVKey<T, boolean, Coded>,
    value: NoInfer<T>,
    options?: WriteOptions,
  ): Effect.Effect<void, WriteRejected | CodingFailure<Coded>>;

  /**
   * Reads and writes a key under one exclusive lock. `f` is a plain function, since the lock belongs
   * to a thread. For a key without a default, `None` removes the value.
   */
  update<T extends StorableValue, HasDefault extends boolean, Coded extends boolean>(
    key: MMKVKey<T, HasDefault, Coded>,
    f: (current: Present<T, HasDefault>) => Present<NoInfer<T>, HasDefault>,
    options?: WriteOptions,
  ): Effect.Effect<void, WriteRejected | CodingFailure<Coded>>;

  has(key: string | MMKVKey<any>): Effect.Effect<boolean>;
  /** Whether there was a value to remove. It is also false when the store turns the removal away. */
  remove(key: string | MMKVKey<any>): Effect.Effect<boolean>;

  /**
   * Runs `body` while no other thread or process can write. It is a plain function, since the lock
   * belongs to a thread, and what it throws is a defect.
   */
  withExclusiveLock<A>(body: (store: MMKVStore) => A): Effect.Effect<A, LockUnavailable>;

  /** The changes made from when the stream starts until the store is closed. */
  readonly changes: Stream.Stream<ChangeBatch>;

  /**
   * The value of a key, and then its latest value whenever it may have changed, until the store is
   * closed. A value that cannot be decoded ends the stream.
   */
  values<T, Coded extends boolean>(
    key: MMKVKey<T, true, Coded>,
  ): Stream.Stream<T, CodingFailure<Coded>>;
  values<T, Coded extends boolean>(
    key: MMKVKey<T, false, Coded>,
  ): Stream.Stream<Option.Option<T>, CodingFailure<Coded>>;
}

type AnyKey = MMKVKey<any, boolean, boolean>;

/** Gives an open store the operations of `EffectStore`. Closing it is left to its owner. */
export function fromStore(store: MMKVStore): EffectStore {
  const present = (key: AnyKey, value: unknown): unknown =>
    key.hasDefault ? value : Option.fromUndefinedOr(value);

  const operations = {
    store,
    get: (key: AnyKey) => attempt(() => present(key, store.get(key as MMKVKey<unknown, false>))),
    set: (key: AnyKey, value: unknown, options?: WriteOptions) =>
      accepted(key.name, () => store.set(key, value, options)),
    update: (key: AnyKey, f: (current: any) => any, options?: WriteOptions) =>
      accepted(key.name, () =>
        store.update(
          key as MMKVKey<unknown, false>,
          (current) =>
            key.hasDefault ? f(current) : Option.getOrUndefined(f(Option.fromUndefinedOr(current))),
          options,
        ),
      ),
    has: (key: string | AnyKey) => Effect.sync(() => store.contains(key)),
    remove: (key: string | AnyKey) => Effect.sync(() => store.remove(key)),
    withExclusiveLock: (body: (store: MMKVStore) => unknown) =>
      Effect.suspend(() => {
        const result = store.withExclusiveLock<unknown>(body);
        return result.locked
          ? Effect.succeed(result.value)
          : Effect.fail(new LockUnavailable({ message: 'The store is closed or suspended' }));
      }),
    changes: Stream.orDie(Stream.fromAsyncIterable(store.changes(), (error) => error)),
    values: (key: AnyKey) =>
      Stream.map(
        Stream.fromAsyncIterable(store.values(key as MMKVKey<unknown, false>), codingError),
        (value) => present(key, value),
      ),
  };
  return operations as unknown as EffectStore;
}

/**
 * Opens a store, and closes it with the scope. `client` is what opens it, which is the module of a
 * backend, such as `import * as mhkv from 'node-mhkv'`.
 *
 * ```ts
 * class Preferences extends Context.Service<Preferences, EffectStore>()('app/Preferences') {}
 *
 * const PreferencesLive = Layer.effect(Preferences, open(mhkv, { directory, mode }));
 * ```
 */
export function open(
  client: Pick<MHKVClient, 'open'>,
  options: OpenOptions,
): Effect.Effect<EffectStore, OpenError, Scope.Scope> {
  const acquire = Effect.try({
    try: () => client.open(options),
    catch(error) {
      if (!(error instanceof MMKVError)) throw error;
      return new OpenError({ code: error.code, message: error.message, cause: error });
    },
  });
  return Effect.map(
    Effect.acquireRelease(acquire, (store) => Effect.sync(() => store.close())),
    fromStore,
  );
}
