import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, onTestFinished, test } from 'vitest';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { Mode, open, type ChangeTransport, type MMKVStore } from '../src/index.js';

const indexUrl = new URL('../dist/index.js', import.meta.url).href;

/** A process that sets each key it is told to "theirs", and tells the test through its own transport. */
function startWriter(directory: string) {
  const script = `
    import { open, Mode } from ${JSON.stringify(indexUrl)};
    const transport = {
      send: (message) => process.send([...message]),
      receive: () => () => {},
    };
    const store = open({
      directory: ${JSON.stringify(directory)},
      mode: Mode.MULTI_PROCESS,
      id: 'shared',
      externalChanges: { transport },
    });
    process.on('message', (key) => store.setString(key, 'theirs'));
    process.send('ready');`;
  const writer = spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  onTestFinished(() => void writer.kill());
  return writer;
}

test('a process hears of the writes of another through a transport alone', async () => {
  const directory = temporaryDirectory();
  const writer = startWriter(directory);
  expect(await once(writer, 'message')).toStrictEqual(['ready', undefined]);

  const transport: ChangeTransport = {
    send: () => {},
    receive(onMessage) {
      const listener = (message: unknown) => onMessage(Uint8Array.from(message as number[]));
      writer.on('message', listener);
      return () => writer.off('message', listener);
    },
  };
  using store = open({
    directory,
    mode: Mode.MULTI_PROCESS,
    id: 'shared',
    externalChanges: { transport },
  });
  for (const key of ['first', 'second']) {
    const heard = new Promise((resolve) => {
      const subscription = store.subscribe((batch) => {
        subscription.cancel();
        resolve([batch.kind, batch.keys, batch.getString(key)]);
      });
    });
    writer.send(key);
    expect(await heard).toStrictEqual(['external-keys', [key], 'theirs']);
  }
  expect(writer.listenerCount('message')).toBe(0);
});

test('a store receives while it has a listener, whether it or the store ends first', () => {
  let receivers = 0;
  const transport: ChangeTransport = {
    send: () => {},
    receive() {
      receivers += 1;
      return () => void (receivers -= 1);
    },
  };
  const openWith = (mode: Mode): MMKVStore =>
    open({ directory: temporaryDirectory(), mode, externalChanges: { transport } });

  const store = openWith(Mode.MULTI_PROCESS);
  expect(receivers).toBe(0);
  const first = store.subscribe(() => {});
  const second = store.subscribeKey('key', () => {});
  expect(receivers).toBe(1);
  first.cancel();
  first.cancel();
  expect(receivers).toBe(1);
  second.cancel();
  expect(receivers).toBe(0);

  const last = store.subscribe(() => {});
  expect(receivers).toBe(1);
  store.close();
  expect(receivers).toBe(0);
  last.cancel();
  store.subscribe(() => {}).cancel();
  expect(receivers).toBe(0);

  // A single-process store has nobody to hear from.
  using single = openWith(Mode.SINGLE_PROCESS);
  using _subscription = single.subscribe(() => {});
  expect(receivers).toBe(0);
});

test('a transport that throws does not fail the write it is told of', () => {
  using store = open({
    directory: temporaryDirectory(),
    mode: Mode.MULTI_PROCESS,
    externalChanges: {
      transport: {
        send: () => {
          throw new Error('offline');
        },
        receive: () => () => {},
      },
    },
  });
  expect(store.setString('key', 'value')).toBe(true);
  expect(store.getString('key')).toBe('value');
});

test('a store that a worker left open with its transport goes on working once the worker ends', () => {
  const directory = temporaryDirectory();
  const workerScript = `
    import { parentPort } from 'node:worker_threads';
    import { open, Mode } from ${JSON.stringify(indexUrl)};
    const store = open({
      directory: ${JSON.stringify(directory)},
      mode: Mode.MULTI_PROCESS,
      externalChanges: {
        transport: { send: () => parentPort.postMessage('sent'), receive: () => () => {} },
      },
    });
    store.setInt32('key', -1);`;
  // The process fails the test by ending with a signal or an error.
  execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import assert from 'node:assert/strict';
     import { once } from 'node:events';
     import { Worker } from 'node:worker_threads';
     import { open, Mode } from ${JSON.stringify(indexUrl)};
     const worker = new Worker(${JSON.stringify(workerScript)}, { eval: true });
     const sent = once(worker, 'message');
     await once(worker, 'exit');
     assert.equal((await sent)[0], 'sent');

     const store = open({ directory: ${JSON.stringify(directory)}, mode: Mode.MULTI_PROCESS });
     assert.equal(store.getInt32('key'), -1);
     // The last message of a burst is sent from a thread of the library.
     for (let i = 0; i < 1000; i++) store.setInt32('key', i);
     await new Promise((resolve) => setTimeout(resolve, 20));
     assert.equal(store.getInt32('key'), 999);
     store.close();`,
  ]);
});
