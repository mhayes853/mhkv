import {
  type Check,
  type CheckResult,
  expectEqual,
  expectThrowsCode,
  runChecks,
  sharedChecks,
} from 'mhkv-e2e-checks';
import * as mhkv from 'react-native-mhkv';
import { defaultDirectory, directory, Expiry, Mode, open, openTemporary } from 'react-native-mhkv';

/** What only an app on a device has: other processes, and links between files for backups. */
const nativeChecks: Check[] = [
  [
    'External changes, compaction, and what a change batch says',
    () => {
      const store = openTemporary({
        mode: Mode.MULTI_PROCESS,
        externalChanges: { pollingEveryMs: 100, notifications: false },
        compaction: { opportunisticAfterMs: 100 },
      });
      const batches: unknown[] = [];
      const sub = store.subscribe((b) =>
        batches.push([b.kind, b.reason ?? null, b.hasChangeCandidatesUnder('user')]),
      );
      store.setString('user.name', 'blob');
      store.setString('other', 'blob');
      store.close();
      sub.cancel();
      expectEqual(
        batches,
        [
          ['local-keys', null, true],
          ['local-keys', null, false],
          ['whole-store', 'closed', true],
        ],
        'batches',
      );
      expectThrowsCode(
        () => openTemporary({ compaction: { opportunisticAfterMs: 0 } }),
        'invalid-argument',
        'compaction interval',
      );
    },
  ],
  [
    'Encryption, rekey, expiry, backup, and restore',
    () => {
      const base = defaultDirectory();
      const backupDir = `${base}-e2e-backup`;
      const store = open({
        directory: base,
        mode: Mode.SINGLE_PROCESS,
        id: 'rn-e2e.backup',
        encryption: { cipher: 'aes256', key: 'secret-1' },
      });
      try {
        store.removeAll();
        store.setString('keep', 'v1', { expiry: Expiry.never() });
        store.backUp(backupDir);
        store.setString('keep', 'v2');
        expectEqual(store.restore(backupDir), true, 'restore');
        expectEqual(store.getString('keep'), 'v1', 'restored value');
        store.rekey({ cipher: 'none' });
        expectEqual(store.isEncrypted, false, 'decrypted');
        expectEqual(store.getString('keep'), 'v1', 'after decrypt');
      } finally {
        store.close();
        directory(base).removeStore('rn-e2e.backup');
        directory(backupDir).removeStore('rn-e2e.backup');
      }
    },
  ],
];

export const runAllChecks = (): CheckResult[] =>
  runChecks([...sharedChecks(mhkv), ...nativeChecks]);
