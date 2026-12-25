# mhkv (Blood)

[Blood](https://blood-lang.org) bindings for [mhkv](https://github.com/mhayes853/mhkv), a Swift
implementation of [MMKV](https://github.com/Tencent/MMKV), Tencent's memory-mapped key-value store.

The package reaches the store only through the C interface of `MHKVC`
([`mhkv.h`](../swift/Sources/CMHKV/include/mhkv.h)), so what Blood writes can be read from Swift
and [react-native-mmkv](https://github.com/mrousavy/react-native-mmkv) without converting it. It
depends on nothing but Blood's standard library.

> [!WARNING]
> Blood is an early pre-alpha, and says itself not to use it in production. This package is
> written against 0.0.22, and a later version may not compile it.

```blood
namespace app

const USERNAME: mhkv.Key<str> = mhkv.Key { name: "username" }
const VOLUME: mhkv.DefaultedKey<f64> = mhkv.DefaultedKey { name: "volume", default: 0.5 }

pub fn main() needs { std.sys.Stdio } fails { mhkv.Error, std.sys.IoError } {
    provide { mhkv.Native } {
        let store = mhkv.Store.open(directory: "/var/lib/app", mode: .SingleProcess)?
        defer mhkv.Store.release(move store)

        let _ = USERNAME.set(store, "blob")
        let _ = VOLUME.update(store) { volume => volume + 0.25 }
        std.sys.Stdio.write_out("${USERNAME.get(store) ?? "nobody"} ${VOLUME.get(store)}\n")?
        store.close()?
    }
}
```

Whatever touches a store `needs { mhkv.Native }`, which `main` or a test provides.
[`example/main.blood`](example/main.blood) is a longer program.

## Installation

| Platform | Status |
|---|---|
| Linux, x86-64 | Built and tested |
| macOS, arm64 | Built and tested |

You need Blood 0.0.22, Clang 16 or later, and, to build the library, Swift 6.3 or later. Linux
also needs binutils and the headers of zlib, and macOS needs Xcode, which has Clang and Swift.

A Blood package cannot run a script as it is built, so the static library is built first, from a
checkout of this repository:

```sh
Scripts/build-c-library.sh --static --output blood/mhkv/lib
```

Then make `blood/mhkv` a member of your workspace, by copying it or as a submodule, and depend on
it:

```blood
Package {
    name: "app"
    entry: "app.main"
    deps: [Dep { name: "mhkv", allow_ffi: true }]
}
```

`blood pkg add` cannot fetch it from Git, because the library is not checked in.

On Linux the library carries the Swift runtime, and macOS has its own, so the program you build
needs no Swift where it runs. Blood builds programs for macOS 15 or later. The library runs on macOS
13, so set `MACOSX_DEPLOYMENT_TARGET=13.0` as you run `blood build` for a program that does too.

The package compares the version of the library's interface with the one it was written against before
it does anything else, and fails with `Error.AbiMismatch`, or traps where there is no error to
return.

## Opening a store

A store is opened with a value of `Config`, whose fields can be passed as they are. Only `directory`
and `mode` have no default. There is no global configuration.

```blood
let store = mhkv.Store.open(
    directory: "/var/lib/app", mode: .MultiProcess, id: "session"
    encryption: .Aes256(b"secret"), default_expiry: .After(std.time.seconds(86400))
)?
```

| Field | Default | Meaning |
|---|---|---|
| `directory` | | Where the store's files are |
| `mode` | | `.SingleProcess` or `.MultiProcess`. Every opener must agree on it, because the wrong choice loses writes |
| `id` | `"mmkv.default"` | The store's name in its directory |
| `read_only` | `false` | |
| `encryption` | `.None` | `.Aes128(key)` or `.Aes256(key)`. A `Config` is printed without the key |
| `expected_capacity` | `0` | The size to make a new file, in bytes |
| `compaction` | `.OnDemand` | `.Opportunistic(after)` also reclaims space once the store has been idle |
| `recovery` | `.Discard` | `.Recover` keeps what it can of a damaged file |
| `file_protection` | `.CompleteUntilFirstUserAuthentication` | When iOS lets the files be read |
| `compare_before_set` | `false` | Skips a write of the value a key already has |
| `item_size_limit` | `.None` | The largest key and value to accept, in bytes |
| `default_expiry` | `.Never` | How long a value is kept when its write does not say |
| `external_changes` | `.Default` | How a multi-process store watches for changes made elsewhere |

`Store.open_temporary()` opens a store in a new temporary directory, for tests, and
`Config.temporary()` is its configuration, to change first.

Opening an encrypted store with the wrong key fails with `Error.WrongEncryptionKey`. Opening it
with no key succeeds, but the store reads nothing, writes nothing, and says why in the log.

### Lifetime

- `store.close()?` closes the store's files, for every store in the process that is open over them.
  A closed store can still be used: it reads nothing and writes nothing. Closing it again does
  nothing.
- `mhkv.Store.release(move store)` frees the handle. The compiler refuses to use the store after it.
  A store that is not released leaks its handle, so `defer` it where you open it.
- Closing or suspending a store inside `with_lock`, which would wait for itself, fails with
  `Error.Locked`.

A store can be borrowed by any task: `fork`, `all`, `race` and `par_for` all accept one.

## Values

A store's file records no types, so a value is read by naming its type. A missing key is `.None`,
which a stored zero or empty value is not.

```blood
let _ = store.set("launches", 1i64)
let launches = store.get<i64>("launches")          // .Some(1)
let _ = store.update<i64>("launches") { n => (n ?? 0) + 1 }
```

| Type | Stored as |
|---|---|
| `bool`, `i32`, `u32`, `i64`, `u64`, `f32`, `f64`, `str`, `Vec<u8>`, `Vec<str>` | Itself |
| `mhkv.Number` | An integer as a double, the only number JavaScript reads |
| `std.time.Timestamp` | An ISO 8601 string with milliseconds, as in Swift and JavaScript |
| `std.Uuid` | Its text in uppercase, as in Swift |

A write returns whether the value was stored, and does not fail. It is refused when the key is
empty, the store is read-only, suspended or closed, the value is over the limit, or a string
contains U+0000.

`get_into` reads bytes into a buffer that is used again, `get_with` passes them to a function,
`set_bytes` writes borrowed ones, and `value_size` is the size of a string or bytes without reading
them.

A type of your own says how it is stored by implementing `Value`:

```blood
enum Theme { Light, Dark }

impl mhkv.Value for Theme {
    fn kind() -> mhkv.Kind { .Text }
    fn to_stored(theme: Theme) -> mhkv.Stored { .Text(match theme { .Light => "light", .Dark => "dark" }) }
    fn from_stored(move stored: mhkv.Stored) -> Option<Theme> {
        match stored {
            .Text(name) if name == "light" => .Some(.Light)
            .Text(name) if name == "dark" => .Some(.Dark)
            _ => .None
        }
    }
}
```

### Expiry

A write takes an expiry as its last argument: `.Never`, `.After(duration)` or `.At(timestamp)`.
Without one, the store's `default_expiry` applies. Expiry counts in whole seconds, rounded up.

```blood
let _ = store.set("otp", "123456", .After(std.time.seconds(30)))
```

`is_expiry_enabled` says whether the file records expiries, and `disable_expiry` returns it to the
format without them, which react-native-mmkv reads.

## Keys

String keys always work: `contains`, `keys`, `keys_under("settings")`, `len`, `is_empty`, `remove`,
`remove_many`, `remove_under` and `remove_all`. `import_all` copies another store into this one.

A typed key pairs a name with a type. There are six, with the same methods: `get`, `set`, `update`,
`contains`, `remove` and `changes`.

| Stored as | May be missing | Has a default |
|---|---|---|
| A built-in type, or your own `Value` | `Key<T>` | `DefaultedKey<T>` |
| JSON | `JsonKey<T>` | `DefaultedJsonKey<T>` |
| Your own `Format` | `FormatKey<T, F>` | `DefaultedFormatKey<T, F>` |

```blood
@derive(Eq, Show, std.Json)
struct Window { width: i64, height: i64 }

const WINDOW: mhkv.DefaultedJsonKey<Window> = mhkv.DefaultedJsonKey {
    name: "window", default: Window { width: 800, height: 600 }
}

let window = WINDOW.get(store)?
let _ = WINDOW.update(store) { old => Window { width: 1024, ..old.clone() } }?
```

Reading a JSON key fails with `std.json.Bad`, and one with a format with `mhkv.BadValue`, when what
is stored does not decode. A default stands in for a missing value only, so it does not hide a
damaged one.

A `Format` stores a type from any package, in any encoding:

```blood
@derive(Copy)
struct Millis {}

impl mhkv.Format<std.time.Duration> for Millis {
    fn kind(format: Millis) -> mhkv.Kind { .I64 }
    fn encode(format: Millis, d: std.time.Duration) -> Option<mhkv.Stored> { .Some(.I64(d.ns / 1000000)) }
    fn decode(format: Millis, move stored: mhkv.Stored) -> std.time.Duration fails { mhkv.BadValue } {
        match stored { .I64(ms) => std.time.millis(ms), _ => fail mhkv.BadValue { reason: "not an integer" } }
    }
}

const TIMEOUT: mhkv.DefaultedFormatKey<std.time.Duration, Millis> = mhkv.DefaultedFormatKey {
    name: "timeout", format: Millis {}, default: std.time.Duration { ns: 5000000000 }
}
```

## Exclusive lock

`with_lock` runs a block with nothing else reading or writing the store, in this process or another.
It returns `.None` when the store is suspended or closed, and the block did not run. What the block
changes is one change to whoever listens. Locks nest.

```blood
let moved = store.with_lock() {
    let balance = store.get<i64>("alice") ?? 0
    balance >= 5 && store.set("alice", balance - 5) && store.set("bob", (store.get<i64>("bob") ?? 0) + 5)
}                                                  // .Some(true), .Some(false) or .None
```

It is not a transaction: a block that fails keeps what it had already written. The lock belongs to
the thread, so a block that ends on another one than it began on traps.

## Changes

`changes` follows a store from the call on, `changes_to` one key, and `changes_under` the keys under
a prefix. Read them on a task of your own:

```blood
fn follow(store: mhkv.Store) needs { mhkv.Native, std.sys.Poll } fails { std.sys.IoError, std.tasks.Cancelled } {
    let changes = store.changes()
    defer mhkv.Changes.cancel(move changes)
    while changes.next()? is .Some(change) {
        if change.has_change_candidate("theme") { redraw(store.get<Theme>("theme")) }
    }
}
```

- `.LocalKeys(keys)` were changed by one call, or one locked block, in this process.
  `.ExternalKeys(keys)` were changed by another process, or another copy of MMKV. `.WholeStore(reason)`
  means any key may read differently, because of `.ExternalChange`, `.Resumed`, `.RestoredFromBackup`
  or `.Closed`.
- `is_external`, `has_change_candidate(key)` and `has_change_candidates_under(prefix)` answer for
  every kind.
- `next` waits, and stops waiting when its task is cancelled. After `.WholeStore(.Closed)` it
  returns `.None`. `next_timeout` gives up, `try_next` does not wait, and `borrow_fd` is readable
  while there is something to read, for an event loop.
- A reader that falls behind misses no key, but what waits for it is merged: one `.LocalKeys` with
  every local key, one `.ExternalKeys` with every external key, each key once and in the order it
  first changed, and one `.WholeStore` for each reason, which takes the place of `.ExternalKeys`. They
  arrive in the order the first of each did.
- `Changes` is linear: the compiler makes sure it is cancelled, and only once.
- While something listens, a multi-process store watches for changes made elsewhere by itself.
  `Config.external_changes` says how, and `check_for_external_changes` looks at once.

## Directories, backups and maintenance

```blood
let directory = mhkv.Directory { path: "/var/lib/app" }
store.back_up("/var/backups/app")?
let found = store.restore("/var/backups/app")?     // false when it holds no copy of this store
store.close()?
let removed = directory.remove_store("session")?
```

- `Directory`: `contains_store`, `is_store_valid`, `remove_store`, `remove_all_stores`,
  `back_up_store`, `back_up_all_stores`, `restore_store` and `restore_all_stores`.
- `Store`: `sync`, `trim`, `release_memory`, `byte_size`, `used_byte_size`, `rekey`, `suspend`,
  `resume` and `is_suspended`.

## Errors

What can fail for a reason fails with `mhkv.Error`, which has a variant for each status of the C
interface. `status()` is its code, and `message()` a description. `Locked` and `AbiMismatch` are this
package's own, and have no code.

```blood
let store = mhkv.Store.open(config) catch {
    mhkv.Error.WrongEncryptionKey => return false
    error => fail error
}
```

## Logs and integrity failures

`Logs.open()` takes over the library's log for the process, which otherwise goes to standard error,
and `IntegrityFailures.open()` hears of every store whose file fails a check. Both are read as
changes are, and closed with `close`.

```blood
let logs = mhkv.Logs.open()
defer mhkv.Logs.close(move logs)
logs.forward()?                                    // to std.Log, until the task is cancelled
```

`Logs.set_minimum_level` says what is logged, and `.None` logs nothing. Messages are not merged, so
read the log for as long as it is open.

## Threads

The library calls back on threads of its own, which no Blood code runs on. [`callbacks.c`](mhkv/callbacks.c)
copies what it is told into a queue, which Blood reads.

## Departures from `BINDINGS.md`

- **Changes, logs and integrity failures are read, and not passed to a callback.** Blood cannot give
  C a closure to call. A task that reads them takes the place of a callback, and nothing can fail
  across the C interface.
- **A change does not read values.** It is a plain value that holds its keys and not the store, so
  read from the store, which the task that follows it has at hand.
- **Three functions of the header are not wrapped.** `mhkv_store_with_exclusive_lock` takes a
  callback, so `with_lock` uses the pair of functions beside it. The two that ask a batch about a key
  need the batch, which does not outlive its callback, so `Change` answers in their place.
- **The raw layer is private to the package.** Its operations take handles that nothing checks, so a
  program could free one twice with no sign in its own code that it might.
- **A key is not a property, and a store is not a collection.** Typed keys, `contains`, `keys` and
  `len` take their place.
- **There is no integration with a UI framework.** `changes` is what one would be built on.

## Development

```sh
blood/test.sh              # builds the library, and runs every test
blood/test.sh --interop    # also reads stores that Swift wrote, and has Swift read Blood's
```

`MHKV_SKIP_LIBRARY=1` uses the library that is already in `mhkv/lib`.
