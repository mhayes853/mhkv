import {
  type Check,
  type CheckResult,
  expectEqual,
  expectThrowsCode,
  runChecks,
  sharedChecks,
} from 'mhkv-e2e-checks';
import * as mhkv from 'react-native-mhkv';
import { Mode, openTemporary } from 'react-native-mhkv';

/** What only an app on a device has, which is other processes. */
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
];

export const runAllChecks = (): CheckResult[] =>
  runChecks([...sharedChecks(mhkv), ...nativeChecks]);
