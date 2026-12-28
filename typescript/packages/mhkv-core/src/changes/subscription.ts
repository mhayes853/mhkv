import type { ChangeBatch } from './batch.js';

export const DISPOSE: typeof Symbol.dispose = (
  typeof Symbol.dispose === 'symbol' ? Symbol.dispose : Symbol.for('Symbol.dispose')
) as typeof Symbol.dispose;

export interface Subscription extends Disposable {
  cancel(): void;
  /** Alias for `cancel()` matching `react-native-mmkv`'s `Listener.remove()`. */
  remove(): void;
  [Symbol.dispose](): void;
}

export interface ChangesOptions {
  readonly signal?: AbortSignal;
}

/** A `Subscription` that calls `onCancel` the first time it is cancelled, however that is done. */
export function createSubscription(onCancel: () => void): Subscription {
  let cancelled = false;
  const cancel = (): void => {
    if (cancelled) return;
    cancelled = true;
    onCancel();
  };
  return { cancel, remove: cancel, [DISPOSE]: cancel };
}

/** Shared subscription/abort/wake-up driver for change and value iterators. */
export function createSubscriptionAsyncIterable<T>(
  store: { readonly isClosed: boolean },
  subscribe: (listener: (batch: ChangeBatch) => void) => Subscription,
  createHandlers: () => {
    onEvent(batch: ChangeBatch, finish: () => void): void;
    takePending(): { readonly has: true; readonly value: T } | { readonly has: false };
    clearPending(): void;
  },
  options?: ChangesOptions,
): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      const signal = options?.signal;
      if (signal?.aborted || store.isClosed) {
        const done = () => Promise.resolve({ done: true as const, value: undefined });
        return { next: done, return: done };
      }

      const handlers = createHandlers();
      let done = false;
      let wake: (() => void) | null = null;

      const notifyWaiter = (): void => {
        const fn = wake;
        wake = null;
        fn?.();
      };

      const finish = (): void => {
        if (done) return;
        done = true;
        sub.cancel();
        signal?.removeEventListener('abort', abort);
        notifyWaiter();
      };

      const sub = subscribe((batch) => {
        if (done) return;
        handlers.onEvent(batch, finish);
        notifyWaiter();
      });

      const abort = (): void => {
        handlers.clearPending();
        finish();
      };
      signal?.addEventListener('abort', abort, { once: true });
      // Another thread may have closed the store before the subscription could hear of it.
      if (store.isClosed) finish();

      return {
        async next(): Promise<IteratorResult<T>> {
          while (true) {
            try {
              const pending = handlers.takePending();
              if (pending.has) {
                return { done: false, value: pending.value };
              }
            } catch (err) {
              finish();
              throw err;
            }
            if (done) return { done: true, value: undefined };
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        },
        return(): Promise<IteratorResult<T>> {
          handlers.clearPending();
          finish();
          return Promise.resolve({ done: true, value: undefined });
        },
      };
    },
  };
}
