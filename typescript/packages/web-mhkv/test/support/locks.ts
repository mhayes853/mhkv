/** The one part of the Web Locks API that is used: an exclusive lock, and a signal to stop waiting. */
export class FakeLocks {
  readonly #last = new Map<string, Promise<void>>();

  async request(
    name: string,
    { signal }: { signal: AbortSignal },
    hold: () => Promise<void>,
  ): Promise<void> {
    const previous = this.#last.get(name) ?? Promise.resolve();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    this.#last.set(
      name,
      previous.then(() => held),
    );
    try {
      await Promise.race([previous, aborted(signal)]);
      await hold();
    } finally {
      release();
    }
  }
}

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error));
  });
