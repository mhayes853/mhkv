import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Key, Mode, open, openTemporary, type ChangeBatch } from '../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexUrl = new URL('../src/index.js', import.meta.url).href;

function makeTempDir(prefix = 'mhkv-mt-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Sets `key` to "2" in the store "shared" from a process of its own, which is done on return. */
function writeFromAnotherProcess(directory: string, key: string): void {
  execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import { open, Mode } from ${JSON.stringify(indexUrl)};
     const store = open({ directory: ${JSON.stringify(directory)}, mode: Mode.MULTI_PROCESS, id: 'shared' });
     store.setString(${JSON.stringify(key)}, '2');
     store.close();`,
  ]);
}

/** What a batch says changed, as one value to compare. */
const summary = (batch: ChangeBatch): string =>
  batch.kind === 'whole-store' ? batch.reason : `${batch.kind}:${batch.keys.join(',')}`;

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

test('two handles on the same files share changes and listeners', () => {
  const dir = makeTempDir();
  try {
    using h1 = open({ directory: dir, mode: Mode.SINGLE_PROCESS, id: 'shared' });
    using h2 = open({ directory: dir, mode: Mode.SINGLE_PROCESS, id: 'shared' });

    const seen: { keys: readonly string[]; value: string | undefined }[] = [];
    using sub = h1.subscribe((batch) => {
      seen.push({ keys: batch.keys, value: batch.getString('greeting') });
    });

    h2.setString('greeting', 'hello from handle 2');
    assert.equal(h1.getString('greeting'), 'hello from handle 2');
    assert.deepEqual(seen, [{ keys: ['greeting'], value: 'hello from handle 2' }]);

    sub.cancel();
    sub.cancel(); // idempotent
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('subscription cancelled during callback and store closed while listeners attached', async () => {
  using store = openTemporary();
  let calls = 0;

  const sub = store.subscribe(() => {
    calls += 1;
    sub.cancel();
  });

  store.setString('a', '1');
  store.setString('b', '2');
  assert.equal(calls, 1);

  // Close store while callback listener and AsyncIterable are attached.
  const externalEvents: boolean[] = [];
  const sub2 = store.subscribe((b) => externalEvents.push(b.isExternal));

  const iter = store.changes()[Symbol.asyncIterator]();
  const valIter = store.values(Key.string('k', { default: 'def' }))[Symbol.asyncIterator]();
  const initial = await valIter.next();
  assert.deepEqual(initial, { done: false, value: 'def' });

  store.close();
  assert.deepEqual(externalEvents, [false]);

  const closeBatch = await iter.next();
  assert.equal(closeBatch.done, false);
  assert.deepEqual(closeBatch.value.keys, []);
  assert.equal(closeBatch.value.isExternal, false);
  assert.equal((await iter.next()).done, true);
  assert.equal((await valIter.next()).done, true);

  sub2.cancel();
});

test('changes() keeps a restore that waits with other changes', async () => {
  const backup = makeTempDir('mhkv-backup-');
  try {
    using store = openTemporary();
    store.setString('a', 'backed up');
    store.backUp(backup);

    const iter = store.changes()[Symbol.asyncIterator]();
    store.setString('a', 'later');
    assert.equal(store.restore(backup), true);
    const local = await iter.next();
    assert.equal(local.value.kind, 'local-keys');
    assert.deepEqual(local.value.keys, ['a']);
    const restored = await iter.next();
    assert.equal(restored.value.kind, 'whole-store');
    assert.equal(restored.value.reason, 'restored-from-backup');
    assert.deepEqual(restored.value.keys, []);
    assert.equal(restored.value.isExternal, false);
    assert.equal(restored.value.getString('a'), 'backed up');
  } finally {
    fs.rmSync(backup, { recursive: true, force: true });
  }
});

test('a change by another process names its keys without checking for one', async () => {
  const dir = makeTempDir('mhkv-external-');
  try {
    using store = open({ directory: dir, mode: Mode.MULTI_PROCESS, id: 'shared' });
    store.setString('mine', '1');
    const heard = new Promise<{ keys: readonly string[]; isExternal: boolean }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('No external change arrived')), 10_000);
      store.subscribe((batch) => {
        clearTimeout(timeout);
        resolve({ keys: batch.keys, isExternal: batch.isExternal });
      });
    });
    writeFromAnotherProcess(dir, 'theirs');
    assert.deepEqual(await heard, { keys: ['theirs'], isExternal: true });
    assert.equal(store.getString('theirs'), '2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a manual store hears of an external change only when it checks', async () => {
  const dir = makeTempDir('mhkv-manual-');
  try {
    using store = open({
      directory: dir,
      mode: Mode.MULTI_PROCESS,
      id: 'shared',
      externalChanges: 'manual',
    });
    const heard: string[] = [];
    using _sub = store.subscribe((batch) => heard.push(summary(batch)));
    writeFromAnotherProcess(dir, 'theirs');
    await sleep(750); // The default interval, three times over.
    assert.deepEqual(heard, []);
    store.checkForExternalChanges();
    assert.deepEqual(heard, ['external-keys:theirs']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a store hears of external changes by polling alone, and by notifications', async () => {
  for (const externalChanges of [
    { pollingEveryMs: 20, notifications: false },
    'notifications-only',
  ] as const) {
    const dir = makeTempDir('mhkv-watch-');
    try {
      using store = open({
        directory: dir,
        mode: Mode.MULTI_PROCESS,
        id: 'shared',
        externalChanges,
      });
      const heard: string[] = [];
      using _sub = store.subscribe((batch) => heard.push(summary(batch)));
      writeFromAnotherProcess(dir, 'theirs');
      const limit = Date.now() + 10_000;
      while (heard.length === 0 && Date.now() < limit) await sleep(10);
      assert.deepEqual(heard, ['external-keys:theirs'], JSON.stringify(externalChanges));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('changes() keeps local and external keys apart, and says why any key may differ', async () => {
  const dir = makeTempDir('mhkv-kinds-');
  try {
    using store = open({
      directory: dir,
      mode: Mode.MULTI_PROCESS,
      id: 'shared',
      externalChanges: 'manual',
    });
    const iter = store.changes()[Symbol.asyncIterator]();
    store.setString('b', '1');
    writeFromAnotherProcess(dir, 'theirs.name');
    store.setString('a', '1');
    store.setString('b', '2');

    const local = (await iter.next()).value;
    assert.equal(summary(local), 'local-keys:b,a');
    assert.equal(local.isExternal, false);
    const external = (await iter.next()).value;
    assert.equal(summary(external), 'external-keys:theirs.name');
    assert.equal(external.isExternal, true);
    assert.equal(external.hasChangeCandidate('theirs.name'), true);
    assert.equal(external.hasChangeCandidate('theirs'), false);
    assert.equal(external.hasChangeCandidatesUnder('theirs'), true);
    assert.equal(external.hasChangeCandidatesUnder('theirs', { separator: '/' }), false);

    store.suspend();
    store.resume();
    const resumed = (await iter.next()).value;
    assert.equal(summary(resumed), 'resumed');
    assert.equal(resumed.isExternal, true);
    assert.equal(resumed.hasChangeCandidate('anything'), true);

    store.close();
    const closed = (await iter.next()).value;
    assert.equal(summary(closed), 'closed');
    assert.equal(closed.isExternal, false);
    assert.equal((await iter.next()).done, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a store closed with a subscription nobody cancelled does not crash the exit', () => {
  // Closing the store lets go of its listeners, after which their handles can be collected. The
  // process fails the test by ending with a signal or an error.
  execFileSync(process.execPath, [
    '--expose-gc',
    '--input-type=module',
    '-e',
    `import assert from 'node:assert/strict';
     import { openTemporary, raw } from ${JSON.stringify(indexUrl)};
     const store = openTemporary();
     let calls = 0;
     for (let i = 0; i < 200; i++) store.subscribe(() => { calls += 1; });
     store.close();
     assert.equal(calls, 200);
     for (let i = 0; i < 5; i++) {
       globalThis.gc();
       await new Promise((resolve) => setTimeout(resolve, 5));
     }
     // Take up the memory the handles gave back.
     globalThis.others = Array.from({ length: 400 }, () => raw.mhkv_configuration_create_temporary());`,
  ]);
});

test('concurrent worker_threads access and cross-thread change callbacks', async () => {
  const dir = makeTempDir('mhkv-workers-');
  try {
    using mainStore = open({ directory: dir, mode: Mode.MULTI_PROCESS, id: 'mt' });
    const receivedFromWorkers = new Set<string>();

    const allHeard = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Timed out waiting for worker changes; got ${receivedFromWorkers.size}`)),
        10_000,
      );
      const sub = mainStore.subscribe((batch) => {
        for (const k of batch.keys) {
          receivedFromWorkers.add(k);
        }
        if (receivedFromWorkers.size >= 40) {
          clearTimeout(timeout);
          sub.cancel();
          resolve();
        }
      });
    });

    const workerScript = `
      import { workerData, parentPort } from 'node:worker_threads';
      import { open, Mode } from ${JSON.stringify(indexUrl)};

      const { dir, workerId, count } = workerData;
      const store = open({ directory: dir, mode: Mode.MULTI_PROCESS, id: 'mt' });
      for (let i = 0; i < count; i++) {
        store.setInt32(\`w\${workerId}.k\${i}\`, workerId * 1000 + i);
        store.withExclusiveLock((s) => {
          const cur = s.getInt32('shared_counter') ?? 0;
          s.setInt32('shared_counter', cur + 1);
        });
      }
      parentPort.postMessage('done');
    `;

    const workerCount = 4;
    const perWorker = 10;
    const workers = Array.from({ length: workerCount }, (_, workerId) => {
      return new Promise<void>((resolve, reject) => {
        const w = new Worker(workerScript, {
          eval: true,
          workerData: { dir, workerId, count: perWorker },
        });
        w.on('error', reject);
        w.on('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`Worker ${workerId} exited with code ${code}`));
        });
      });
    });

    await Promise.all([...workers, allHeard]);

    // Every atomic increment across all 4 threads must be accounted for without lost updates.
    assert.equal(mainStore.getInt32('shared_counter'), workerCount * perWorker);
    for (let w = 0; w < workerCount; w++) {
      for (let i = 0; i < perWorker; i++) {
        assert.equal(mainStore.getInt32(`w${w}.k${i}`), w * 1000 + i);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Silence unused import warning for `here`.
void here;

test('snapshots follow another process and refresh after suspension', { timeout: 10000 }, async () => {
  const directory = makeTempDir();
  try {
    using store = open({ directory, mode: Mode.MULTI_PROCESS, id: 'shared', externalChanges: 'manual' });
    const keys = { mine: Key.string('mine'), theirs: Key.string('theirs') };
    store.set(keys.mine, '1');
    const snapshots = store.snapshots(keys)[Symbol.asyncIterator]();
    assert.deepEqual((await snapshots.next()).value, { mine: '1', theirs: undefined });
    writeFromAnotherProcess(directory, 'theirs');
    store.checkForExternalChanges();
    assert.deepEqual((await snapshots.next()).value, { mine: '1', theirs: '2' });
    store.suspend();
    const waiting = store.snapshots(keys)[Symbol.asyncIterator]();
    const next = waiting.next();
    writeFromAnotherProcess(directory, 'mine');
    store.resume();
    assert.deepEqual((await next).value, { mine: '2', theirs: '2' });
    store.close();
    assert.equal((await snapshots.next()).done, true);
    assert.equal((await waiting.next()).done, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
