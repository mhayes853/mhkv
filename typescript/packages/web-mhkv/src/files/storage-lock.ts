/** Another tab, worker, or load has the files open, and just one can. */
export class StorageInUseError extends Error {
  readonly storage: string;

  constructor(storage: string) {
    super(
      `The storage "${storage}" is in use by another tab, a worker, or an earlier loadMHKV(). ` +
        'Only one can have it open at a time.',
    );
    this.name = 'StorageInUseError';
    this.storage = storage;
  }
}

/** How long a page that was just reloaded can take to let go of what it had. */
export const RELOAD_TIMEOUT = 2000;

/**
 * Takes the lock that says who has a storage's files open, and returns what gives it up. The browser
 * gives it up when the worker ends.
 */
export async function lockStorage(storage: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const hold = () => new Promise<void>((release) => resolve(release));
    navigator.locks
      .request(`mhkv:${storage}`, { signal: AbortSignal.timeout(RELOAD_TIMEOUT) }, hold)
      .catch((error: Error) => {
        reject(error.name === 'TimeoutError' ? new StorageInUseError(storage) : error);
      });
  });
}
