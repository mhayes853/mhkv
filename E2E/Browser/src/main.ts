import { type ActionName, run } from './actions';
import { runHooks } from './hooks';
import type { Request, Response } from './worker';

let worker: Worker | undefined;

function runInWorker(name: ActionName, parameters: unknown[]): Promise<unknown> {
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const { port1, port2 } = new MessageChannel();
  worker.postMessage({ name, parameters } satisfies Request, [port2]);
  return new Promise((resolve, reject) => {
    port1.onmessage = ({ data }: MessageEvent<Response>) => {
      port1.close();
      if ('error' in data) reject(new Error(String(data.error)));
      else resolve(data.value);
    };
  });
}

const e2e = { page: run, worker: runInWorker, runHooks };

declare global {
  interface Window {
    e2e: typeof e2e;
  }
}

window.e2e = e2e;
