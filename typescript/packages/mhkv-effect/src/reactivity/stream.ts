import { Effect, Queue, Stream, type Scope } from 'effect';
import { Reactivity } from 'effect/reactivity';
import type { SnapshotKeys } from 'mhkv-core';
import { subscribeSnapshot } from 'mhkv-core/keys';
import { LockUnavailable } from '../errors.js';
import type { Snapshot, SnapshotFailure } from '../observations.js';
import type { EffectStore } from '../store.js';

/** Other sources that can refresh a query in addition to the selected store keys. */
export interface StreamOptions {
  readonly reactivityKeys?: Reactivity.KeysInput;
}

/** Subscribe to both sources before asking for the initial read. Only one pending read is needed. */
function triggers(source: EffectStore, keys: SnapshotKeys, topics?: Reactivity.KeysInput) {
  const { store } = source;
  return Stream.callback<'read' | 'close', never, Reactivity.Reactivity>(
    (queue) => Effect.gen(function* () {
      const refresh = () => {
        if (store.isClosed) {
          // Switch away from the running query before ending the outer stream.
          Queue.offerUnsafe(queue, 'close');
          Queue.endUnsafe(queue);
        } else {
          Queue.offerUnsafe(queue, 'read');
        }
      };
      if (!store.isClosed) {
        yield* Effect.acquireRelease(
          Effect.sync(() => subscribeSnapshot(store, keys, refresh)),
          (sub) => Effect.sync(() => sub.cancel()),
        );
        if (topics) {
          const service = yield* Reactivity.Reactivity;
          yield* Effect.acquireRelease(
            Effect.sync(() => service.registerUnsafe(topics, refresh)),
            (cancel) => Effect.sync(cancel),
          );
        }
      }
      refresh();
    }),
    { bufferSize: 1, strategy: 'sliding' },
  );
}

/**
 * Run a query on each fresh snapshot, outside the store lock. A change to the selected keys or
 * an invalidation of the supplied topics interrupts unfinished work. Closing ends the stream.
 */
export function stream<K extends SnapshotKeys, A, E, R>(
  source: EffectStore,
  keys: K,
  query: (snapshot: Snapshot<K>) => Effect.Effect<A, E, R>,
  options?: StreamOptions,
): Stream.Stream<A, E | SnapshotFailure<K>, Exclude<R, Scope.Scope> | Reactivity.Reactivity> {
  const selection = { ...keys };
  const read = source.snapshot(selection);
  return triggers(source, selection, options?.reactivityKeys).pipe(
    Stream.switchMap((trigger) => {
      if (trigger === 'close') return Stream.empty;
      return Stream.unwrap(Effect.match(read, {
        onFailure: (error) => error instanceof LockUnavailable ? Stream.empty : Stream.fail(error),
        onSuccess: (snapshot): Stream.Stream<A, E | SnapshotFailure<K>, Exclude<R, Scope.Scope>> =>
          Stream.fromEffect(Effect.scoped(query(snapshot))),
      }));
    }),
  );
}
