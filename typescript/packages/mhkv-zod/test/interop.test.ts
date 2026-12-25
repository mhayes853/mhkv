import assert from 'node:assert/strict';
import test from 'node:test';
import { Mode, open } from 'node-mhkv';
import * as z from 'zod';
import { zodFields } from '../src/index.js';

const directory = process.env['MHKV_INTEROP_DIRECTORY'];

const settings = zodFields(
  'settings',
  z.object({
    fontSize: z.number(),
    theme: z.string().optional(),
    nickname: z.string().nullable(),
    tags: z.array(z.string()),
    icon: z.instanceof(Uint8Array),
    sync: z.object({ isEnabled: z.boolean(), note: z.string().optional() }),
  }),
);

const sample = {
  fontSize: 14,
  theme: 'dark',
  nickname: null,
  tags: ['a', 'ç'],
  icon: new Uint8Array([0, 255]),
  sync: { isEnabled: true },
};

// The other side is swift/Tests/MHKVTests/BindingInteropTests.swift.
test('Swift and TypeScript read objects that the other spread over keys', { skip: !directory }, () => {
  const openInterop = (id: string) => open({ directory: directory!, mode: Mode.SINGLE_PROCESS, id });
  using fromSwift = openInterop('fields-written-by-swift');
  assert.deepEqual(fromSwift.get(settings), sample);
  using toSwift = openInterop('written-by-typescript-fields');
  toSwift.removeAll();
  assert.equal(toSwift.set(settings, sample), true);
});
