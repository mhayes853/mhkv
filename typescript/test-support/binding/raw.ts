import { MHKV_CHANGE_LOCAL_KEYS, MHKV_WHOLE_STORE_REASON_NONE } from 'mhkv-core/raw';
import { expect, test } from 'vitest';
import type { LoadBinding } from './host.js';

/** Tests what every raw layer does with handles and values that the idiomatic one never gives it. */
export function testRaw(load: LoadBinding): void {
  async function loadStore() {
    const { raw } = (await load()).mhkv;
    const configuration = raw.mhkv_configuration_create_temporary();
    const store = raw.mhkv_store_open(configuration).store!;
    return { raw, configuration, store };
  }

  test('a raw handle works until it is destroyed, which is harmless twice', async () => {
    const { raw, configuration, store } = await loadStore();
    expect(() => raw.mhkv_store_count(configuration as never)).toThrow('Invalid MHKV handle');
    expect(() => raw.mhkv_store_count({} as never)).toThrow(TypeError);
    raw.mhkv_configuration_destroy(configuration);
    raw.mhkv_configuration_destroy(configuration);
    raw.mhkv_configuration_destroy(null);
    expect(() => raw.mhkv_store_open(configuration)).toThrow('already destroyed');
    raw.mhkv_store_destroy(store);
    raw.mhkv_store_destroy(store);
    expect(() => raw.mhkv_store_count(store)).toThrow('already destroyed');
  });

  test('raw arguments of the wrong type are rejected', async () => {
    const { raw, store } = await loadStore();
    const invalid: [() => unknown, ErrorConstructor][] = [
      [() => raw.mhkv_store_get_bool(store, 1 as never), TypeError],
      [() => raw.mhkv_store_set_bool(store, 'key', 1 as never, 0n), TypeError],
      [() => raw.mhkv_store_set_int32(store, 'key', '1' as never, 0n), TypeError],
      [() => raw.mhkv_store_set_int64(store, 'key', 1 as never, 0n), TypeError],
      [() => raw.mhkv_store_set_int64(store, 'key', 2n ** 63n, 0n), RangeError],
      [() => raw.mhkv_store_set_uint64(store, 'key', -1n, 0n), RangeError],
      [() => raw.mhkv_store_set_bytes(store, 'key', [1] as never, 0n), TypeError],
      [() => raw.mhkv_store_set_strings(store, 'key', ['\0'], 0n), TypeError],
      [() => raw.mhkv_store_set_strings(store, 'key', 'text' as never, 0n), TypeError],
      [() => raw.mhkv_store_subscribe(store, null as never), TypeError],
    ];
    for (const [call, type] of invalid) expect.soft(call, String(call)).toThrow(type);
    expect(raw.mhkv_store_count(store)).toBe(0);
    raw.mhkv_store_destroy(store);
  });

  test('a change batch made by the caller is read, and what is not one is rejected', async () => {
    const { raw } = (await load()).mhkv;
    const batch = {
      kind: MHKV_CHANGE_LOCAL_KEYS,
      wholeStoreReason: MHKV_WHOLE_STORE_REASON_NONE,
      isExternal: false,
      keys: ['', 'user.name'],
    };
    expect(raw.mhkv_change_batch_has_change_candidate(batch, '')).toBe(true);
    expect(raw.mhkv_change_batch_has_change_candidate(batch, 'user')).toBe(false);
    expect(raw.mhkv_change_batch_has_change_candidates_under(batch, 'user', null)).toBe(true);
    expect(() => raw.mhkv_change_batch_has_change_candidate({} as typeof batch, 'user')).toThrow(
      TypeError,
    );
  });

  test('mhkv_store_with_exclusive_lock passes on what its body throws', async () => {
    const { raw, store } = await loadStore();
    expect(() =>
      raw.mhkv_store_with_exclusive_lock(store, () => {
        throw new Error('in the body');
      }),
    ).toThrow('in the body');
    expect(raw.mhkv_store_set_bool(store, 'after', true, 0n)).toBe(true);
    raw.mhkv_store_destroy(store);
  });
}
