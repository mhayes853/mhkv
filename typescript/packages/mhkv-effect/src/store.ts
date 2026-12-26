import { observations, present, type Observations } from './observations.js';
import { Effect, Option, Stream, type Scope } from 'effect';
import {
  MMKVError,
  type ChangeBatch,
  type MHKVClient,
  type MMKVKey,
  type MMKVStore,
  type OpenOptions,
  type StorableValue,
  type WriteOptions,
} from 'mhkv-core';
import {
  codingError,
  LockUnavailable,
  OpenError,
  WriteRejected,
  type CodingError,
  type CodingFailure,
} from './errors.js';

const attempt = <A>(body: () => A): Effect.Effect<A, CodingError> =>
  Effect.try({ try: body, catch: codingError });

const accepted = (key: string, write: () => boolean): Effect.Effect<void, WriteRejected | CodingError> =>
  Effect.flatMap(attempt(write), (wasWritten) =>
    wasWritten
      ? Effect.void
      : Effect.fail(new WriteRejected({ key, message: `The store turned a write of "${key}" away` })),
  );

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
export interface EffectStore extends Observations {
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
  const operations = {
    ...observations(store),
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
