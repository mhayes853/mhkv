import { type MHKVClient, type MMKVStore, Mode } from 'web-mhkv';

/** Few enough keys that the store is rewritten often, to get rid of the values they had before. */
const KEYS = 20;
const PADDING = 'x'.repeat(500);
const WRITES_PER_TURN = 100;

const openWritten = (mhkv: MHKVClient<MMKVStore>): MMKVStore =>
  mhkv.open({ directory: '/mmkv', mode: Mode.SINGLE_PROCESS, id: 'e2e.interrupted' });

/** Gives a key the number of its write, over and over until something stops the page or worker. */
export function startWriting(mhkv: MHKVClient<MMKVStore>): void {
  const store = openWritten(mhkv);
  let write = 0;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    for (let count = 0; count < WRITES_PER_TURN; count++, write++) {
      store.setString(`key.${write % KEYS}`, `${write}:${PADDING}`);
    }
    port2.postMessage(undefined);
  };
  port2.postMessage(undefined);
}

export interface Written {
  /** The number of the last write that was saved. */
  readonly last: number;
  readonly isValid: boolean;
  /** The keys that do not have what they had right after the last write. */
  readonly wrong: readonly string[];
}

/** What is left of the writes that something stopped. */
export function writtenBefore(mhkv: MHKVClient<MMKVStore>): Written {
  const isValid = mhkv.directory('/mmkv').isStoreValid('e2e.interrupted');
  const store = openWritten(mhkv);
  const saved = Array.from({ length: KEYS }, (_, key) => store.getString(`key.${key}`) ?? '');
  const last = Math.max(...saved.map((value) => Number(value.split(':')[0])));
  const wrong = saved.flatMap((value, key) => {
    const expected = last - ((last - key) % KEYS);
    return value === `${expected}:${PADDING}` ? [] : [`key.${key}`];
  });
  return { last, isValid, wrong };
}
