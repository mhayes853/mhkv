import { Data, Effect } from 'effect';
import { KeyCodingError, type LockResult, type MMKVError, type MMKVStatus } from 'mhkv-core';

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

/** The value read or returned under a lock, or the failure to take it. */
export function fromLock<A>(result: LockResult<A>): Effect.Effect<A, LockUnavailable> {
  return result.locked
    ? Effect.succeed(result.value)
    : Effect.fail(new LockUnavailable({ message: 'The store is closed or suspended' }));
}

/** How using a key can fail: only a key with a coding can fail to code its value. */
export type CodingFailure<Coded extends boolean> = [Coded] extends [false] ? never : CodingError;

/** The failure for a `KeyCodingError`. Anything else that is thrown is a defect. */
export function codingError(error: unknown): CodingError {
  if (!(error instanceof KeyCodingError)) throw error;
  const { key, operation, message, cause } = error;
  return new CodingError({ key, operation, message, cause });
}
