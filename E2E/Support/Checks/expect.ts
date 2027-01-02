import { MMKVError, type MMKVStatus } from 'mhkv-core';

export function expectEqual<T>(actual: T, expected: T, what: string): void {
  const a = JSON.stringify(actual, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
  const e = JSON.stringify(expected, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
  if (a !== e) {
    throw new Error(`${what}: expected ${e}, got ${a}`);
  }
}

export function expectThrowsCode(fn: () => void, code: MMKVStatus, what: string): void {
  try {
    fn();
  } catch (err) {
    if (err instanceof MMKVError && err.code === code) {
      return;
    }
    throw new Error(`${what}: expected MMKVError(${code}), got ${String(err)}`);
  }
  throw new Error(`${what}: expected MMKVError(${code}), but did not throw`);
}
