import { type Check, expectEqual, expectThrowsCode } from 'mhkv-e2e-checks';
import { type MHKVClient, type MMKVStore, Expiry, Mode } from 'web-mhkv';

const ID = 'e2e.secret';

/** What the shared checks leave out, as far as a browser has it. */
export const browserChecks = (mhkv: MHKVClient<MMKVStore>): Check[] => [
  [
    'Encryption, rekeying, expiry, and restoring',
    () => {
      const options = { mode: Mode.SINGLE_PROCESS, id: ID };
      const old = mhkv.open({ ...options, directory: '/old' });
      const store = mhkv.open({
        ...options,
        directory: '/mmkv',
        encryption: { cipher: 'aes256', key: 'secret' },
      });
      try {
        store.setString('kept', 'here', { expiry: Expiry.after(60) });
        expectEqual(store.isExpiryEnabled, true, 'expiry');
        store.rekey({ cipher: 'none' });
        expectEqual(store.getString('kept'), 'here', 'after decrypting');
        old.setString('kept', 'old');
        old.close();
        expectEqual(store.restore('/old'), true, 'restoring');
        expectEqual(store.getString('kept'), 'old', 'after restoring');
      } finally {
        old.close();
        store.close();
        mhkv.directory('/old').removeStore(ID);
        mhkv.directory('/mmkv').removeStore(ID);
      }
    },
  ],
  [
    'What a browser does not have is missing, or fails with an error',
    () => {
      const store = mhkv.openTemporary();
      try {
        expectEqual('sync' in store, false, 'syncing');
        expectThrowsCode(() => store.backUp('/backup'), 'backup-failed', 'backing up');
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
