import type { RawChangeBatch } from 'mhkv-core/raw';
import type { Memory } from './memory.js';
import { type Parameter, text } from './parameters.js';

// The five fields of a `mhkv_change_batch` take a word each, in the order that both functions have them.

export function readChangeBatch(memory: Memory, pointer: number): RawChangeBatch {
  const [kind, wholeStoreReason, isExternal, keys, keyCount] = memory.words(pointer, 5);
  return {
    kind: kind!,
    // It is signed, and what follows the one byte of a `bool` has no meaning.
    wholeStoreReason: wholeStoreReason! | 0,
    isExternal: (isExternal! & 0xff) !== 0,
    keys: Array.from(memory.words(keys!, keyCount!), (key) => memory.terminatedText(key)),
  };
}

/** A change batch, written out for the length of one call. */
export const changeBatch: Parameter<RawChangeBatch> = (batch, scratch) => {
  if (typeof batch?.kind !== 'number' || !Array.isArray(batch.keys)) {
    throw new TypeError('Expected a change batch');
  }
  const { kind, wholeStoreReason, isExternal } = batch;
  const keys = batch.keys.flatMap((key) => text(key, scratch) as number[]);
  const list = scratch.words(keys);
  return [scratch.words([kind, wholeStoreReason, Number(isExternal), list, keys.length])];
};
