import { expect, test } from 'vitest';
import { Mode, open } from '../src/index.js';

const interopDir = process.env.MHKV_INTEROP_DIRECTORY;
const encryptionKey = 'interop-secret';

function openInterop(id: string, encrypted: boolean) {
  return open({
    directory: interopDir!,
    mode: Mode.SINGLE_PROCESS,
    id: encrypted ? `${id}-encrypted` : id,
    encryption: encrypted ? { cipher: 'aes256', key: encryptionKey } : undefined,
  });
}

test.skipIf(!interopDir)('interop: reads stores written by Swift and writes stores for Swift to read', () => {
  for (const encrypted of [false, true]) {
    // 1. Read store written by swift/Tests/MHKVTests/BindingInteropTests.swift
    using fromSwift = openInterop('written-by-swift', encrypted);
    expect(fromSwift.getBoolean('bool')).toBe(true);
    expect(fromSwift.getInt32('int32')).toBe(-2147483648);
    expect(fromSwift.getUint32('uint32')).toBe(4294967295);
    expect(fromSwift.getInt64('int64')).toBe(-9223372036854775808n);
    expect(fromSwift.getUint64('uint64')).toBe(18446744073709551615n);
    expect(fromSwift.getFloat('float')).toBe(1.5);
    expect(fromSwift.getDouble('double')).toBe(Math.PI);
    expect(fromSwift.getString('string')).toBe('blob ✓ 日本語');
    expect(fromSwift.getString('empty')).toBe('');
    expect(fromSwift.getBytes('bytes')).toStrictEqual(new Uint8Array([0, 1, 2, 254, 255]));
    expect(fromSwift.getStrings('strings')).toStrictEqual(['a', '', 'ç']);
    expect(fromSwift.getDouble('number')).toBe(42);
    expect(fromSwift.count).toBe(12);

    // 2. Write the exact same values for Swift's BindingInteropTests to read back.
    using toSwift = openInterop('written-by-typescript', encrypted);
    toSwift.removeAll();
    expect(toSwift.setBoolean('bool', true)).toBe(true);
    expect(toSwift.setInt32('int32', -2147483648)).toBe(true);
    expect(toSwift.setUint32('uint32', 4294967295)).toBe(true);
    expect(toSwift.setInt64('int64', -9223372036854775808n)).toBe(true);
    expect(toSwift.setUint64('uint64', 18446744073709551615n)).toBe(true);
    expect(toSwift.setFloat('float', 1.5)).toBe(true);
    expect(toSwift.setDouble('double', Math.PI)).toBe(true);
    expect(toSwift.setString('string', 'blob ✓ 日本語')).toBe(true);
    expect(toSwift.setString('empty', '')).toBe(true);
    expect(toSwift.setBytes('bytes', new Uint8Array([0, 1, 2, 254, 255]))).toBe(true);
    expect(toSwift.setStrings('strings', ['a', '', 'ç'])).toBe(true);
    expect(toSwift.setDouble('number', 42)).toBe(true);
    expect(toSwift.count).toBe(12);
  }
});
