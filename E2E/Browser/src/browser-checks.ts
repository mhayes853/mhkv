import { type Check, expectEqual, expectThrowsCode } from 'mhkv-e2e-checks';
import { type MHKVClient, type MMKVStore, Mode } from 'web-mhkv';

/** What the shared checks leave out, as far as a browser has it. */
export const browserChecks = (mhkv: MHKVClient<MMKVStore>): Check[] => [
  [
    'What a browser does not have is missing, or fails with an error',
    () => {
      const store = mhkv.openTemporary();
      try {
        expectEqual('sync' in store, false, 'syncing');
        expectThrowsCode(
          () => mhkv.openTemporary({ mode: Mode.MULTI_PROCESS }),
          'invalid-argument',
          'another process',
        );
      } finally {
        store.close();
      }
    },
  ],
];
