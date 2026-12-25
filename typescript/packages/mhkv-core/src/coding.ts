/** How a value is turned into the type a plain key stores, and back. Either may throw. */
export interface ValueCoding<T, Stored> {
  readonly encode: (value: T) => Stored;
  readonly decode: (stored: Stored) => T;
}

/** A value could not be turned into what a key stores, or back. `cause` is what was thrown. */
export class KeyCodingError extends Error {
  readonly key: string;
  readonly operation: 'encode' | 'decode';
  override readonly cause: unknown;

  constructor(key: string, operation: 'encode' | 'decode', cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Could not ${operation} the value for "${key}": ${reason}`);
    this.name = 'KeyCodingError';
    this.key = key;
    this.operation = operation;
    this.cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Runs a part of a coding, so that what it throws says which key and operation failed. */
export function coding<R>(key: string, operation: 'encode' | 'decode', body: () => R): R {
  try {
    return body();
  } catch (error) {
    throw new KeyCodingError(key, operation, error);
  }
}
