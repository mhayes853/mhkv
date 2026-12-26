# mhkv (Go)

Go bindings for [mhkv](https://github.com/mhayes853/mhkv), a Swift
implementation of [MMKV](https://github.com/Tencent/MMKV), Tencent's memory-mapped key-value store.

The package reaches MMKV exclusively through the C interface of `MHKVC`
([`mhkv.h`](../swift/Sources/CMHKV/include/mhkv.h)), so a store written from Go can be
read from Swift, Python, and [react-native-mmkv](https://github.com/mrousavy/react-native-mmkv)
without converting any data. It depends on nothing beyond the Go standard library.

```go
package main

import (
	"fmt"
	"log"

	mhkv "github.com/mhayes853/mhkv/go"
)

func main() {
	store, err := mhkv.Open(mhkv.Config{
		Directory: "/var/lib/app/mmkv",
		Mode:      mhkv.ModeSingleProcess,
	})
	if err != nil {
		log.Fatal(err)
	}
	defer store.Close()

	store.SetString("username", "blob")
	store.SetFloat64("volume", 0.8)

	if name, ok := store.String("username"); ok {
		fmt.Println("username:", name)
	}
	if volume, ok := store.Float64("volume"); ok {
		fmt.Println("volume:", volume)
	}
}
```

## Installation and building

The Go module links statically against `libmhkv.a`, built by
[`Scripts/build-c-library.sh`](../Scripts/build-c-library.sh) `--static`.

Requirements:
- Go 1.24 or later with CGo enabled (`CGO_ENABLED=1`)
- Swift 6.3 or later toolchain (to build `libmhkv.a`)
- zlib development headers (`zlib1g-dev` and `binutils` on Debian/Ubuntu)

From a checkout of this repository:

```sh
cd go
go generate ./...
go test ./...
```

`go generate ./...` runs `../Scripts/build-c-library.sh --static --output internal/raw/lib`,
producing `libmhkv.a` and a copy of `mhkv.h`. On Linux, `libmhkv.a` bundles the
static Swift runtime so the resulting Go binary needs no Swift installation at run time; on macOS
the system provides `/usr/lib/swift`.

| Platform | Go | Status |
| --- | --- | --- |
| Linux, x86-64 | 1.24+ | Built and tested |
| macOS, arm64 | 1.24+ | Built and tested |
| Windows | | Not supported: the vendored MMKV core has no Windows sources |

At package initialization (`init`), the raw layer checks `mhkv_abi_version()` against the
`MHKV_ABI_VERSION` it was built with and panics on a mismatch.

## Opening a store

Configuration is passed as a `Config` value to `Open`; there is no global configuration.
`Mode` has no zero-value default because choosing the wrong mode loses writes — every `Config`
must explicitly specify `ModeSingleProcess` or `ModeMultiProcess`:

```go
store, err := mhkv.Open(mhkv.Config{
	Directory:        "/var/lib/app/mmkv",
	Mode:             mhkv.ModeMultiProcess,
	ID:               "session",
	Encryption:       mhkv.AES256String("secret-key"),
	ExpectedCapacity: 8192,
	Recovery:         mhkv.RecoveryRecover,
	CompareBeforeSet: true,
	ItemSizeLimit:    64 * 1024,
	DefaultExpiry:    mhkv.ExpireAfter(time.Hour),
	ExternalChanges:  mhkv.ExternalChangesPolling(time.Second),
})
```

`ExternalChanges` decides how a multi-process store watches for changes made by other processes
while it has listeners:

| Value | Hears from other mhkv processes as they write | Polls |
| --- | --- | --- |
| `ExternalChangesDefault` (the zero value) | Yes | Every 250 ms, for writers such as `react-native-mmkv` |
| `ExternalChangesPolling(every)` | Yes | At that interval |
| `ExternalChangesPolling(every, WithoutNotifications())` | No, nor tells them of its writes | At that interval |
| `ExternalChangesNotificationsOnly` | Yes | No |
| `ExternalChangesManual` | No, nor tells them of its writes | No: only reads, writes, and `store.CheckForExternalChanges()` notice changes |

`Compaction` decides when a single-process store reclaims the space left by overwritten or removed
values:

- `CompactionOnDemand` (the zero value) does so only when a write runs out of room.
- `CompactionOpportunistic` also does so in a nearly full file once the store has been idle for
  500 ms, and `CompactionOpportunisticAfter(d)` once it has been idle for `d`. This can move stalls
  out of a burst of writes at the cost of more disk writes.

An interval that is not positive fails `Open` with `StatusInvalidArgument`, and one shorter than a
millisecond is raised to one.

Opening the same files twice in one process returns two `*Store` handles over one underlying
store: they share their contents and listeners, and the first configuration wins.

For tests and short-lived stores:

```go
store, err := mhkv.OpenTemporary()
```

Or obtain a `Config` pointing at a new temporary directory and customize it before calling `Open`:

```go
cfg, err := mhkv.TemporaryConfig()
cfg.Mode = mhkv.ModeMultiProcess
store, err := mhkv.Open(cfg)
```

## Closing a store

`Store` implements `io.Closer`. Closing is explicit and releases the store's memory and files so
the store can be removed or restored over:

```go
defer store.Close()
```

- A closed store remains safe to use: reads return `(zero, false)`, writes return `false`, and
  error-returning operations return an `*Error` matching `StatusStoreIsClosed`.
- Closing one `*Store` closes every `*Store` handle over the same files in this process.
- Letting go of the last reference frees the C handle via `runtime.AddCleanup` without closing
  the store's files.
- Calling `Close()` or `Suspend()` from inside an `Exclusive` block on the same store's files
  returns `ErrLocked` without calling C.

## Values and writes

MMKV files record no types, so a value is read by naming its type. Direct typed methods on
`*Store` use Go's `(value, ok)` comma-ok idiom, keeping a missing key `(zero, false)` distinct
from a stored zero or empty value `(zero, true)`:

| Go type | Read method | Write method |
| --- | --- | --- |
| `bool` | `store.Bool(key)` | `store.SetBool(key, v)` |
| `int` (stored as `int64`) | `store.Int(key)` | `store.SetInt(key, v)` |
| `uint` (stored as `uint64`) | `store.Uint(key)` | `store.SetUint(key, v)` |
| `int32` | `store.Int32(key)` | `store.SetInt32(key, v)` |
| `uint32` | `store.Uint32(key)` | `store.SetUint32(key, v)` |
| `int64` | `store.Int64(key)` | `store.SetInt64(key, v)` |
| `uint64` | `store.Uint64(key)` | `store.SetUint64(key, v)` |
| `float32` | `store.Float32(key)` | `store.SetFloat32(key, v)` |
| `float64` | `store.Float64(key)` | `store.SetFloat64(key, v)` |
| `string` | `store.String(key)` | `store.SetString(key, v)` |
| `[]byte` | `store.Bytes(key)` | `store.SetBytes(key, v)` |
| `[]string` | `store.Strings(key)` | `store.SetStrings(key, v)` |
| `int64` as JS `number` (`float64`) | `store.Number(key)` | `store.SetNumber(key, v)` |

`store.ValueSize(key)` returns the byte length of a stored string or byte slice without copying it.

Every write returns `bool` reporting whether the store accepted the value, and never panics on
refusal (empty key, NUL byte in key/string, read-only, suspended, closed, over `ItemSizeLimit`,
or `Number` outside `±2^53`).

Package-level generic helpers work with all built-in `Value` types as well as defined types backed
by them (such as `type Theme string`):

```go
type Theme string

mhkv.Set(store, "theme", Theme("dark"))
theme, ok := mhkv.Get[Theme](store, "theme")

mhkv.SetMany(store, map[string]float64{"score.1": 10.0, "score.2": 12.5})
scores := mhkv.GetMany[float64](store, []string{"score.1", "score.2"})
```

## Expiring values

Expiry is passed explicitly to a write via `WriteOption` (`Expiry` implements `WriteOption`):

```go
store.SetString("otp", "123456", mhkv.ExpireAfter(30*time.Second))
store.SetString("token", tok, mhkv.ExpireAt(expiresAt))
store.SetString("pinned", page, mhkv.ExpireNever())
```

Omitting an expiry option uses the store's `Config.DefaultExpiry` (never, by default).
`store.ExpiryEnabled()` reports whether the file is in the expiring format, and
`store.DisableExpiry()` rewrites it back to the non-expiring format compatible with
`react-native-mmkv`.

## Keys and typed keys

String keys work everywhere:

```go
store.Contains("username")
store.Count()
store.Keys()
store.KeysUnder("settings")                                 // "." separator by default
store.KeysUnder("path", mhkv.WithSeparator("/"))
store.Remove("username")
store.RemoveMany([]string{"a", "b"})
store.RemoveUnder("settings")
store.RemoveAll()
store.RemoveAllKeepingCapacity()
store.ImportAll(legacyStore)
```

Typed keys pair a name with a type (and optional default) once, reading and writing the same
underlying keys as the string APIs:

```go
var (
	KeyUsername = mhkv.NewKey[string]("username")
	KeyVolume   = mhkv.NewKey[float64]("volume").WithDefault(0.5)
)

KeyUsername.Set(store, "blob")
name, ok := KeyUsername.Get(store) // ("blob", true)
vol := KeyVolume.Value(store)      // 0.5 when missing
```

## Converters

User types go through a `Converter[T]`, which reads via `*Reader` and writes via `*Writer` (the
writer carries the write's expiry options automatically):

```go
type Settings struct {
	Theme    string  `json:"theme"`
	FontSize float64 `json:"fontSize"`
}

var KeySettings = mhkv.NewConvertedKey("settings", mhkv.JSON[Settings]()).
	WithDefault(Settings{Theme: "light", FontSize: 14})

_, err := KeySettings.Set(store, Settings{Theme: "dark", FontSize: 16})
cfg, err := KeySettings.Value(store)
```

Built-in converters (all standard library only):
- `JSON[T]()` — UTF-8 JSON string via `encoding/json` (compatible with Swift, Python, and `react-native-mmkv`).
- `TextConverter(encode, decode)` / `BytesConverter(encode, decode)` — plug in any serializer (protobuf, msgpack, cbor, gob, yaml, etc.).
- `TextMarshalerConverter[T]()` / `BinaryMarshalerConverter[T]()` — adapts types implementing `encoding.TextMarshaler`/`TextUnmarshaler` or `encoding.BinaryMarshaler`/`BinaryUnmarshaler` (such as `time.Time` and `netip.Addr`).
- `NumberConverter()` — stores `int64` as a JS-compatible `float64`.

`SetManyConverted` encodes all values before acquiring the lock or writing any entry, so an encode
error leaves the store untouched.

## Errors

Any C status other than `StatusOK` is returned as `*mhkv.Error`, which carries `Status`,
raw `Code`, and `Message`, and unwraps to `Status` (like `os.PathError` and `syscall.Errno`):

```go
var mmkvErr *mhkv.Error
if _, err := dir.Remove("session"); errors.Is(err, mhkv.StatusStoreIsOpen) {
	// store is still open in this process
} else if errors.As(err, &mmkvErr) {
	log.Printf("code=%d msg=%s", mmkvErr.Code, mmkvErr.Message)
}
```

## Exclusive lock

`store.Exclusive` runs a closure with exclusive access to the store — no bare lock/unlock pair is
exposed:

```go
locked, err := store.Exclusive(func() error {
	n, _ := store.Int64("launches")
	store.SetInt64("launches", n+1)
	return nil
})
```

- Pins the calling goroutine to its OS thread with `runtime.LockOSThread()` for the duration of
  the closure, and supports recursive nesting.
- Listeners receive one coalesced batch of changed keys once the outermost `Exclusive` returns.
- Returns `(false, nil)` without running `fn` if the store is suspended or closed.
- Calling `Close()` or `Suspend()` inside `Exclusive` returns `ErrLocked`.
- If user code unpins the thread and `unlock_exclusive` returns `false`, `Exclusive` reports
  `ErrLockThreadMismatch`.

## Change listeners and sequences

Callbacks receive a copied `ChangeBatch` (safe to retain after returning) whose typed read methods
read current values from the store:

```go
cancel := store.Subscribe(func(b mhkv.ChangeBatch) {
	switch b.Kind {
	case mhkv.ChangeLocalKeys:
		upload(b.Keys)
	case mhkv.ChangeExternalKeys:
		refresh(b.Keys)
	case mhkv.ChangeWholeStore:
		if b.Reason != mhkv.ReasonClosed {
			reloadEverything()
		}
	}
	if b.HasChangeCandidate("username") {
		name, _ := b.String("username")
		fmt.Println("username may have changed:", name)
	}
})
defer cancel()
```

A batch is only ever one kind of change:

| `b.Kind` | What changed |
| --- | --- |
| `ChangeLocalKeys` | One operation in this process set or removed `b.Keys` |
| `ChangeExternalKeys` | Another process, or another copy of MMKV in this one, set or removed `b.Keys` |
| `ChangeWholeStore` | Any key may read differently, `b.Keys` is empty, and `b.Reason` says why: `ReasonExternalChange`, `ReasonResumed`, `ReasonRestoredFromBackup`, or `ReasonClosed` |

- `b.HasChangeCandidate(key)` reports whether `key` may have changed: the batch names it, or is a
  whole-store change.
- `b.HasChangeCandidatesUnder(prefix)` asks the same of a prefix and every key under it, and takes
  `WithSeparator` as `KeysUnder` does.
- `b.IsExternal` reports whether the change came from outside this package: external keys, and a
  whole-store change for `ReasonExternalChange` or `ReasonResumed`.

While it has listeners, a multi-process store watches for changes made by other processes by
itself, unless its `Config.ExternalChanges` says otherwise, and tells of them on a thread of its own.

Narrow listeners with `store.SubscribeKey(key, fn)` and `store.SubscribeUnder(prefix, fn)`, or
observe a typed key directly with `Key.Observe(store, fn)` / `mhkv.Observe`. Every
subscription returns an idempotent `CancelFunc`; calling it twice is harmless, and dropping it
does not cancel the subscription.

For Go 1.23+ range-over-func iteration driven by `context.Context`:

```go
for batch := range store.Changes(ctx) {
	fmt.Println("changed:", batch.Kind, batch.Keys)
}

for val, ok := range KeyUsername.Values(ctx, store) {
	fmt.Println(val, ok)
}
```

A consumer of `Changes` that falls behind misses no key, but receives the waiting batches merged by
kind, as in Swift: one `ChangeLocalKeys` batch and one `ChangeExternalKeys` batch, each with its keys
once in the order they first changed, and one `ChangeWholeStore` batch for each reason. A waiting
whole-store batch takes the place of waiting external keys, and local keys are always delivered.
`Values` skips to the newest value.

Breaking out of the loop, cancelling `ctx`, or closing the store automatically cancels the
subscription and ends iteration. Closing the store delivers a last batch for `ReasonClosed` first.

## Directories, backups, and maintenance

`Directory` operates on stores without opening them:

```go
dir := mhkv.Directory("/var/lib/app/mmkv")
store, err := dir.Open(mhkv.Config{Mode: mhkv.ModeSingleProcess, ID: "session"})
dir.Contains("session")
dir.Valid("session")
dir.BackUp("session", "/var/backups/mmkv")
dir.Restore("session", "/var/backups/mmkv")
dir.BackUpAll("/var/backups/mmkv")
dir.RestoreAll("/var/backups/mmkv")
store.Close()
dir.Remove("session")
dir.RemoveAll()
```

Store maintenance methods: `ByteSize()`, `UsedByteSize()`, `Trim()`, `ReleaseMemory()`, `Sync()`,
`Rekey(enc)`, `BackUp(dir)`, `Restore(dir)`, `Suspend()`, `Resume()`, `Suspended()`, and
`CheckForExternalChanges()`.

## Logging and integrity failures

MMKV log messages are bridged to `log/slog.Default()` at initialization (with `file`, `function`,
and `line` attributes):

```go
mhkv.SetLogMinimumLevel(mhkv.LogInfo)
mhkv.SetLogger(mySlogLogger)      // nil restores slog.Default()
mhkv.SetLogHandler(func(m mhkv.LogMessage) {
	fmt.Println(m.Level, m.Text)
})
```

Subscribe to file integrity failures (checksum, file-length, or wrong-key errors on load):

```go
cancel := mhkv.SubscribeToIntegrityFailures(func(f mhkv.IntegrityFailure) {
	slog.Error("mmkv integrity failure", "id", f.ID, "kind", f.Kind)
})
defer cancel()
```

Both log handlers and integrity failure callbacks run while MMKV holds the store's lock and must
not read or write a store.

## Threads and concurrency

`*Store`, `Directory`, `Expiry`, `Encryption`, `ExternalChanges`, `Compaction`, `Key`,
`ConvertedKey`, `ChangeBatch`, and `CancelFunc` are all safe to use concurrently from multiple
goroutines. Callbacks run on the OS thread that made or noticed the change; panics inside callbacks
are recovered before returning to C and passed to `SetCallbackPanicHandler` (defaulting to
`slog.Error`).

## Departures from `BINDINGS.md`

[`BINDINGS.md`](../BINDINGS.md) lists recommendations ("should") where each language chooses its
own idiom. This binding departs from three of them:

- **No UI or reactive framework integration.** Go has no dominant reactive UI framework;
  `Observe`, `Changes`, and `Values` provide the primitives any UI layer can build on.
- **No properties or property delegates.** Go has no properties or descriptors; typed `Key[T]`
  and `ConvertedKey[T]` values with methods serve this role.
- **No sum types or pattern matching.** Go uses `(T, bool)` comma-ok returns for missing values
  and `*Error` + `Status` with `errors.Is` / `errors.As` for status errors.

The raw layer lives in `internal/raw`, mirroring `mhkv.h` one-to-one with a header parity
test in `internal/raw/parity_test.go`.
