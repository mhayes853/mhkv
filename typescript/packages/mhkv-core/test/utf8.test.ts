import { expect, test, vi } from 'vitest';

test('text is encoded the same without a TextEncoder', async () => {
  const texts = ['', 'key', 'ç ✓ 日本語', '👋', 'lone \ud83d', '\udc4b lone', '\ud83dx'];
  const expected = texts.map((text) => new TextEncoder().encode(text));
  vi.stubGlobal('TextEncoder', undefined);
  const { encodeUtf8 } = await import('../src/utf8.js');
  expect(texts.map((text) => encodeUtf8(text))).toStrictEqual(expected);
});
