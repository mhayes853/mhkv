# Durability and shared-store tests

These are process tests for macOS and Linux. Run them from a checkout with Bash, Swift 6.3
or later, a C++20 compiler and zlib development headers. The suite uses the Swift package at
the repository root and the C++ core in [Reference](../../Reference/README.md). It runs
independently of the Expo app.

From this directory, use the parent script or run a single case directly.

```sh
./run.sh                       # Four recovery cases, as in CI
./run.sh --list                # Show the case names without building
./run.sh lost-append release-sync
./run.sh --repeat 5 rewrite
./rewrite.sh                   # One interrupted rewrite
./run.sh writers               # Three concurrent writer trials
./run.sh --all                 # Recovery cases and concurrent writers
```

The parent builds the release probe once per invocation. SwiftPM locates the executable.
The probe uses the public store API for writes and reads. The `DurabilityTesting` SPI
lets it inspect file metadata without recovering the store and interrupt the writer
after a successful data flush. It needs no `-enable-testing` flag.

Each case gets its own temporary directory. The suite stops at the first failure and
exits nonzero. Readiness waits have a 30-second deadline and each probe has a 60-second
alarm, including time spent waiting on locks.

## What to expect

| Case | How it interrupts a Swift write | Required result in each reader |
| --- | --- | --- |
| [overwrite](overwrite.sh) | Save the metadata at sync, then use the data after overwriting the only key | Only `first = 1`, even though the writer saw 3 |
| [lost-append](lost-append.sh) | Save the data at sync, then use the metadata after a third write | Only `first = 1` and `second = 2` |
| [release-sync](release-sync.sh) | Call `releaseMemory()` before the same sync and lost append | The same two values |
| [rewrite](rewrite.sh) | Kill the writer during the in-place removal of two keys | All 5,000 original values, including the two being removed |

The first three cases construct a pair of files from two moments in the same store.
The lost append cases deliberately provoke checksum diagnostics. The rewrite case
uses a real process and a test-only file system hook. After syncing `row-0` through
`row-4999` with Int32 values 1 through 5,000, the writer pauses after the replacement
data reaches the drive and before the new checksum is published. The parent sends
`SIGKILL` and checks the exit status. Before recovery, the probe checks that the first
64 bytes changed, the old checksum fails, and the active journal contains the exact
synced bytes. Missing that window fails the case. These tests do not simulate power loss.

### Where C++ participates

A fresh writable Swift process opens the interrupted copy with default discard recovery,
checks the count and every expected value, syncs and closes. A separate probe verifies the
published length and checksum. Only then does the script copy the data and `.crc` into a
clean directory for a fresh, read-only C++ process to verify. Swift alone handles the journal
and interrupted files. See the [visual walkthrough](../../Visuals/DurabilityTests/index.html).

The optional [writers](writers.sh) control starts Swift and C++ on a healthy shared store
in multi-process mode. Both must signal readiness before either starts writing. Each writes
20,000 distinct keys. Two fresh processes must each read all 40,000 correct values. This
checks disjoint keys, including values of zero, across three fresh stores.
