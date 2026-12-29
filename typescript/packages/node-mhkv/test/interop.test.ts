import { expect, test } from 'vitest';
import { interopValues } from '../../../test-support/interop.js';
import { Mode, open } from '../src/index.js';

const directory = process.env.MHKV_INTEROP_DIRECTORY;

function openInterop(id: string, encrypted: boolean) {
  return open({
    directory: directory!,
    mode: Mode.SINGLE_PROCESS,
    id: encrypted ? `${id}-encrypted` : id,
    encryption: encrypted ? { cipher: 'aes256', key: 'interop-secret' } : undefined,
  });
}

test.skipIf(!directory).for([false, true])(
  'reads what Swift wrote and writes the same for Swift to read (encrypted: %s)',
  (encrypted) => {
    using fromSwift = openInterop('written-by-swift', encrypted);
    using toSwift = openInterop('written-by-typescript', encrypted);
    toSwift.removeAll();
    for (const [key, value] of interopValues) {
      expect(fromSwift.get(key), key.name).toStrictEqual(value);
      expect(toSwift.set(key, value), key.name).toBe(true);
    }
    expect(fromSwift.count).toBe(interopValues.length);
    expect(toSwift.count).toBe(interopValues.length);
  },
);
