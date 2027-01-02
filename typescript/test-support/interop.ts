import { Key, type MHKVClient, type MMKVKey, type MMKVStore, Mode } from 'mhkv-core';
import { expect } from 'vitest';

/** What swift/Tests/MHKVTests/BindingInteropTests.swift writes, and reads back from the binding. */
const VALUES: readonly [MMKVKey<any, false>, unknown][] = [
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

/** Reads the stores that Swift wrote in `directory`, and writes the same to `id` for it to read. */
export function exchangeWithSwift(
  { open }: Pick<MHKVClient<MMKVStore>, 'open'>,
  directory: string,
  id: string,
): void {
  for (const [suffix, encryption] of [
    ['', undefined],
    ['-encrypted', { cipher: 'aes256', key: 'interop-secret' }],
  ] as const) {
    const options = { directory, mode: Mode.SINGLE_PROCESS, encryption };
    using fromSwift = open({ ...options, id: `written-by-swift${suffix}` });
    using toSwift = open({ ...options, id: `${id}${suffix}` });
    toSwift.removeAll();
    for (const [key, value] of VALUES) {
      expect(fromSwift.get(key), key.name + suffix).toStrictEqual(value);
      expect(toSwift.set(key, value), key.name + suffix).toBe(true);
    }
    expect(fromSwift.count).toBe(VALUES.length);
    expect(toSwift.count).toBe(VALUES.length);
  }
}
