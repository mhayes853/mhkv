import { expect, onTestFinished, test } from 'vitest';
import type { MemoryFile } from '../src/files/entries.js';
import { SavedFiles } from '../src/files/saved-files.js';
import { FakeBrowser } from './support/browser.js';

const SIZE = 50_000;

async function openFiles() {
  const files = await SavedFiles.open('files');
  onTestFinished(() => files.close());
  const open = (path: string) =>
    files.system.open(path, { create: true, exclusive: false, truncate: false }) as MemoryFile;
  return { files, open };
}

test('what a file lost is zeros after a reload, though it grew again before the save', async () => {
  new FakeBrowser();
  const { files, open } = await openFiles();
  for (const path of ['/cut', '/replaced']) open(path).write(new Uint8Array(SIZE).fill(1), 0);
  await files.flush();
  open('/cut').resize(10);
  open('/cut').resize(SIZE);
  files.system.remove('/replaced');
  open('/replaced').resize(SIZE);
  await files.close();

  const reloaded = await openFiles();
  const contents = (path: string) => {
    const bytes = new Uint8Array(SIZE + 1);
    const size = reloaded.open(path).read(bytes, 0);
    return { size, sum: bytes.reduce((sum, byte) => sum + byte, 0) };
  };
  expect(contents('/cut')).toStrictEqual({ size: SIZE, sum: 10 });
  expect(contents('/replaced')).toStrictEqual({ size: SIZE, sum: 0 });
});
