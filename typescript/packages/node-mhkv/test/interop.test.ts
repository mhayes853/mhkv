import { expect, test } from 'vitest';
import { Key, Mode, open, type MMKVKey } from '../src/index.js';

const directory = process.env.MHKV_INTEROP_DIRECTORY;

/** What swift/Tests/MHKVTests/BindingInteropTests.swift writes, and reads back from the binding. */
const values: [MMKVKey<any, false>, unknown][] = [
  [Key.boolean('bool'), true],
  [Key.int32('int32'), -2147483648],
  [Key.uint32('uint32'), 4294967295],
  [Key.int64('int64'), -9223372036854775808n],
  [Key.uint64('uint64'), 18446744073709551615n],
  [Key.float('float'), 1.5],
  [Key.double('double'), Math.PI],
  [Key.string('string'), 'blob ✓ 日本語'],
  [Key.string('empty'), ''],
  [Key.bytes('bytes'), new Uint8Array([0, 1, 2, 254, 255])],
  [Key.strings('strings'), ['a', '', 'ç']],
  [Key.double('number'), 42],
];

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
    for (const [key, value] of values) {
      expect(fromSwift.get(key), key.name).toStrictEqual(value);
      expect(toSwift.set(key, value), key.name).toBe(true);
    }
    expect(fromSwift.count).toBe(values.length);
    expect(toSwift.count).toBe(values.length);
  },
);
