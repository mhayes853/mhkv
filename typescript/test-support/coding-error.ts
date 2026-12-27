import type { KeyCodingError } from 'mhkv-core';
import { expect } from 'vitest';

/** Matches a `KeyCodingError` that has `fields`, for `toThrow()`. */
export const codingError = (
  fields: Partial<Record<keyof KeyCodingError, unknown>> = {},
): KeyCodingError => expect.objectContaining({ name: 'KeyCodingError', ...fields });
