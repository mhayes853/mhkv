import { Key, type MMKVKey } from 'mhkv-core';

/** What swift/Tests/MHKVTests/BindingInteropTests.swift writes, and reads back from the binding. */
export const interopValues: readonly [MMKVKey<any, false>, unknown][] = [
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
