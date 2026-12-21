# Durability and shared-store tests

These are process tests for macOS and Linux. Run them from a checkout with Bash, Swift 6.3
or later, a C++20 compiler and zlib development headers. The suite uses the Swift package at
the repository root and the C++ core in [Reference](../../Reference/README.md). It runs
independently of the Expo app.

From this directory, use the parent script or run a single case directly.

```sh
./run.sh                          # The 12 cases run in CI
./run.sh --list                   # Show case names without building
./run.sh lost-append release-sync
./run.sh --repeat 5 rewrite       # Five fresh stores, three kills per store
./CrashRecovery/rewrite.sh --generations 1  # Original single interruption
./CrashRecovery/kill-after-sync.sh --generations 20
./Chaos/persistence.sh --workers 8 --operations 2000 --seed 17
./run.sh --extended counters transfers --repeat 3
./run.sh --all                    # Also run the mixed-engine writers control
```

| Setting | Default (CI) | `--extended` | Accepted values |
| --- | --- | --- | --- |
| `--workers` | 4 | 8 | 2–16 |
| `--operations` per worker | 1,000 | 10,000 | 2–100,000 |
| `--generations` per kill case | 3 | 100 | 1–999 |
| `--seed` | 12345 | New random seed per repetition | 0–999999999 |

Explicit settings override either profile. With no case names, `--extended` includes
the writers control. To replay a workload, pass the case, worker count, operation count,
generation count and seed printed by the runner. Scheduling can still differ.
`--repeat` starts a fresh store each time. Each generation within a case reuses the
previous generation's files.

The parent builds the release probe once per invocation. SwiftPM locates the executable.
The probe uses the public store API for writes and reads. The `DurabilityTesting` SPI
lets it inspect file metadata without recovering the store and interrupt the writer
after a successful data flush. It needs no `-enable-testing` flag.

Each case gets its own temporary directory. The suite stops at the first failure and
exits nonzero. Readiness waits have a 30-second deadline. Each probe has a 60-second
alarm, including time spent waiting on locks. Chaos probes get ten minutes each when
running more than four workers or more than 1,000 operations per worker.

## Concurrent workloads

All workers open the same store in multi-process mode before the parent releases them.
Fresh Swift and C++ readers check the exact key set and every value after the workers
exit. Swift checks the published data length and checksum before C++ receives a copy
of the data and metadata.

- [Persistence](Chaos/persistence.sh) gives each worker its own keys. Seeded operations
  mix writes, removals, reads, memory releases, syncs, trims, reopens and binary values
  up to 64 KiB. Workers check reads against local dictionaries. Both readers replay
  the seeded operations independently after each half of the workload. Before the
  second half, one worker clears the store and every open peer must see it empty.
- [Counters](Chaos/counters.sh) contends on one key with `update`. Each worker logs
  every value it obtains. Together the logs must contain every integer from one to
  the final counter exactly once.
- [Transfers](Chaos/transfers.sh) moves funds among 100 accounts under
  `withExclusiveLock`. A separate process takes locked snapshots during the run.
  Each must contain exactly 100,000 units and no negative balances. Both readers
  reconstruct each final balance from the workers' transfer logs. All workers
  stay alive during transfers. The lock provides no crash rollback guarantee.

## Repeated process death

For each checkpoint below, the writer signals after a successful `sync()` and waits
with the store open. The parent sends `SIGKILL` and requires exit status 137. A fresh
read-only Swift process checks the original store before C++ checks the validated
copy. Each generation must pass before the next writer starts.

| Case | Required result after each kill |
| --- | --- |
| [kill-after-sync](CrashRecovery/kill-after-sync.sh) | The new entry and all previous entries survive. |
| [kill-after-overwrite](CrashRecovery/kill-after-overwrite.sh) | The latest replacement and all accumulated entries survive. |
| [kill-after-remove](CrashRecovery/kill-after-remove.sh) | Removed keys stay absent and all unrelated entries survive. |
| [kill-after-clear](CrashRecovery/kill-after-clear.sh) | A populated store including a 128 KiB value becomes a valid empty store. |

[Lock-holder death](CrashRecovery/kill-during-lock.sh) kills a seeded worker holding
the exclusive lock before it mutates anything. Every peer first confirms that its
nonblocking lock attempt on the metadata file is denied. After the kill, each peer
must increment the generation's counter once on the original store. Both readers
check every generation's counter.

## Interrupted writes

| Case | How it interrupts a Swift write | Required result in each reader |
| --- | --- | --- |
| [overwrite](overwrite.sh) | Save the metadata at sync, then use the data after overwriting the only key | Only `first = 1`, even though the writer saw 3 |
| [lost-append](lost-append.sh) | Save the data at sync, then use the metadata after a third write | Only `first = 1` and `second = 2` |
| [release-sync](release-sync.sh) | Call `releaseMemory()` before the same sync and lost append | The same two values |
| [rewrite](CrashRecovery/rewrite.sh) | Kill the writer during the in-place removal of two keys | All 5,000 checkpointed values, including the two being removed |

The first three cases construct a pair of files from two moments in the same store.
The lost append cases deliberately provoke checksum diagnostics. The rewrite case
uses a real process and a test-only file system hook. After syncing `row-0` through
`row-4999` with Int32 values 1 through 5,000, the writer pauses after the replacement
data flush succeeds and before the new checksum is published. The parent sends
`SIGKILL` and checks the exit status. Before recovery, the probe checks that the first
64 bytes changed, the old checksum fails, and the active journal contains the exact
synced bytes. Missing that window fails the case.

The first generation seeds the rows once. Each subsequent writer opens the previous
Swift recovery directory, checks the last row, increments it and syncs before the
next interrupted removal. Both readers expect `row-4999` to equal 5,000 on the first
pass, 5,001 on the second and so on. This catches a rollback to an older checkpoint
even when all 5,000 keys survive. The original `./rewrite.sh` command still works.

This is the only kill during an in-place rewrite. It exercises the live journal and
writer without orderly cleanup. Checkpoint kills happen after publication, and the
lock-holder test kills before mutation. Recovery here uses a frozen copy, so only
the lock-holder case checks progress on the original locked files. These tests
cover process death. They cannot establish behavior under physical power loss.

### Where C++ participates

A fresh writable Swift process opens the interrupted copy with default discard recovery,
checks the count and every expected value, syncs and closes. A separate probe verifies the
published length and checksum. Only then does the script copy the data and `.crc` into a
clean directory for a fresh, read-only C++ process to verify. Swift alone handles the journal
and interrupted files. See the [walkthrough of the original five experiments](../../Visuals/DurabilityTests/index.html).

The optional [writers](writers.sh) control starts Swift and C++ on a healthy shared store
in multi-process mode. Both must signal readiness before either starts writing. Each writes
20,000 distinct keys. Two fresh processes must each read all 40,000 correct values. This
checks disjoint keys, including values of zero, across three fresh stores.
