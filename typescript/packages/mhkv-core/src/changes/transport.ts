/**
 * Carries messages between the processes that share multi-process stores, so that each one hears of
 * the others' writes, in place of the notifications of the operating system.
 *
 * The processes still have to share the store's files. A message only says that a store changed, and
 * holds no keys or values, so one that is lost, late, repeated, or out of order does no harm: every
 * read and write looks for changes anyway, and only listeners hear of a change later. What a message
 * is made of is private to the library.
 */
export interface ChangeTransport {
  /**
   * Sends `message` to the other processes, which look for the change when it arrives. Sending it to
   * this one as well is harmless. It must not write to the store, and an error it throws is ignored.
   *
   * It is called after each write, or after the last of those that come within a millisecond of each
   * other.
   */
  send(message: Uint8Array): void;
  /**
   * Calls `onMessage` with each message another process sends, until the function it returns is
   * called.
   *
   * Each store calls this when it gets its first listener, and stops when it has none or is closed.
   * Every store that uses the transport should be given every message, and tells which are for it.
   */
  receive(onMessage: (message: Uint8Array) => void): () => void;
}

/** Receives the messages of a transport for as long as anything listens. */
export class ChangeReceiver {
  readonly #transport: ChangeTransport;
  readonly #onMessage: (message: Uint8Array) => void;
  #listeners = 0;
  #stop: (() => void) | undefined;

  constructor(transport: ChangeTransport, onMessage: (message: Uint8Array) => void) {
    this.#transport = transport;
    this.#onMessage = onMessage;
  }

  /** Counts one more listener, until the function this returns is called, however often that is. */
  addListener(): () => void {
    this.#stop ??= this.#transport.receive(this.#onMessage);
    this.#listeners += 1;
    let isListening = true;
    return () => {
      if (!isListening) return;
      isListening = false;
      this.#listeners -= 1;
      if (this.#listeners > 0) return;
      const stop = this.#stop;
      this.#stop = undefined;
      stop?.();
    };
  }
}
