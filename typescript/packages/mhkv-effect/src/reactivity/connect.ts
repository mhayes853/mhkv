import { Effect, type Scope } from 'effect';
import { Reactivity } from 'effect/reactivity';
import type { ChangeBatch, MMKVKey } from 'mhkv-core';
import type { EffectStore } from '../store.js';

type Topic = Extract<Reactivity.KeysInput, readonly unknown[]>[number] & string;

/** Each topic depends on any of the keys listed for it. */
export type Dependencies = { readonly [P in Topic]?: readonly MMKVKey<any>[] };

/** Select the Effect invalidation keys for one complete change batch. */
export type SelectKeys = (batch: ChangeBatch) => Reactivity.KeysInput;

function topicsFor(dependencies: Dependencies) {
  const entries = Object.entries(dependencies);
  return (batch: ChangeBatch) => {
    const topics: string[] = [];
    for (const [topic, keys] of entries) {
      if (keys?.some((key) => batch.hasChangeCandidate(key))) topics.push(topic);
    }
    return topics;
  };
}

/**
 * Forward one invalidation per store batch to the current Reactivity service until the scope closes.
 * The optional callback form runs synchronously on the store's listener and must not throw.
 */
export function connect(
  source: EffectStore,
  dependencies: Dependencies | SelectKeys,
): Effect.Effect<void, never, Reactivity.Reactivity | Scope.Scope> {
  const select = typeof dependencies === 'function' ? dependencies : topicsFor(dependencies);
  return Effect.gen(function* () {
    const service = yield* Reactivity.Reactivity;
    yield* Effect.acquireRelease(
      Effect.sync(() => source.store.subscribe((batch) => service.invalidateUnsafe(select(batch)))),
      (subscription) => Effect.sync(() => subscription.cancel()),
    );
  });
}
