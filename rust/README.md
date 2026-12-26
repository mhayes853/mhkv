# mhkv (Rust)

Rust bindings for [mhkv](https://github.com/mhayes853/mhkv), a Swift
implementation of [MMKV](https://github.com/Tencent/MMKV), Tencent's memory-mapped key-value store.

The crate reaches MMKV exclusively through the C interface of `MHKVC`
([`mhkv.h`](../swift/Sources/CMHKV/include/mhkv.h)), so stores written from Rust can be
read from Swift, Go, Python, and [react-native-mmkv](https://github.com/mrousavy/react-native-mmkv)
without converting any data. The core crate depends on nothing beyond the Rust standard library.

```rust
use mhkv::{Config, Mode, Store};

fn main() -> mhkv::Result<()> {
    let config = Config::new("/var/lib/app/mmkv", Mode::SingleProcess);
    let store = Store::open(&config)?;

    store.set("username", "blob");
    store.set("volume", 0.8_f64);

    if let Some(name) = store.get::<String>("username") {
        println!("username: {name}");
    }
    let volume = store.get::<f64>("volume").unwrap_or(1.0);
    println!("volume: {volume}");

    store.close()?;
    Ok(())
}
```

## Installation and building

The workspace contains two crates:

- `mhkv-sys`: raw `extern "C"` bindings mirroring `mhkv.h` one-to-one.
- `mhkv`: safe, idiomatic Rust API built on `mhkv-sys`.

`mhkv-sys`'s `build.rs` builds and links `libmhkv.a` statically using
[`Scripts/build-c-library.sh`](../Scripts/build-c-library.sh) `--static` (or uses a prebuilt
directory when `MHKV_LIB_DIR` is set). On Linux, `libmhkv.a` bundles the static Swift
runtime so compiled Rust binaries need no Swift installation at run time; on macOS the system
provides `/usr/lib/swift`.

Requirements:

- Rust 1.83 or later
- Swift 6.3 or later toolchain (at build time, unless using `MHKV_LIB_DIR`)
- zlib headers (`zlib1g-dev` and `binutils` on Debian/Ubuntu)
- On macOS, set `MACOSX_DEPLOYMENT_TARGET=13.0` (matching the Swift package's macOS 13 minimum
  deployment target; this workspace sets it in `.cargo/config.toml`)

From a checkout of this repository:

```sh
cd rust
cargo test
cargo test --all-features
```

| Platform | Rust | Status |
| --- | --- | --- |
| Linux, x86-64 | 1.83+ | Built and tested |
| macOS, arm64 | 1.83+ | Built and tested |
| Windows | | Not supported: the vendored MMKV core has no Windows sources |

Optional Cargo features on `mhkv`:

- `log`: adds `logging::bridge_to_log()` to route MMKV log messages into the `log` crate.
- `stream`: implements `futures_core::Stream` for `Changes` and `Values<T>`.

On first use, `mhkv` compares `mhkv_abi_version()` with the `MHKV_ABI_VERSION`
constant it was built against and fails with `Error::AbiMismatch` (or panics on infallible entry
points) if they disagree.

## Opening a store

Configuration is passed as a `&Config` value to `Store::open`; there is no global configuration.
`Mode` has no default because choosing the wrong mode loses writes:

```rust
use std::time::Duration;
use mhkv::{Config, Encryption, Expiry, ExternalChanges, FileProtection, Mode, Recovery, Store};

let config = Config::new("/var/lib/app/mmkv", Mode::MultiProcess)
    .id("session")
    .encryption(Encryption::aes256("secret-key"))
    .expected_capacity(8192)
    .recovery(Recovery::Recover)
    .file_protection(FileProtection::Unchanged)
    .compare_before_set(true)
    .item_size_limit(64 * 1024)
    .default_expiry(Expiry::after(Duration::from_secs(3600)))
    .external_changes(ExternalChanges::polling(Duration::from_secs(1)));

let store = Store::open(&config)?;
```

A multi-process store watches for changes made by other processes while it has listeners:

| `external_changes(...)` | How the store watches |
| --- | --- |
| `ExternalChanges::Default` | Notifications between `mhkv` processes, and a check every 250 ms for other writers |
| `ExternalChanges::NotificationsOnly` | Notifications alone, with no timer |
| `ExternalChanges::polling(every)` | Notifications, and a check every `every` |
| `ExternalChanges::Polling { every, notifications: false }` | The check alone |
| `ExternalChanges::Manual` | Only on reads, writes, and `store.check_for_external_changes()` |

A writable single-process store can reclaim space while it is idle, on top of when a write runs out
of room. That moves stalls out of a burst of writes, at the cost of more disk writes:

```rust
use mhkv::Compaction;

let config = Config::new("/var/lib/app/mmkv", Mode::SingleProcess)
    .compaction(Compaction::opportunistic()); // once idle for 500 ms
let config = config.compaction(Compaction::Opportunistic { after: Duration::from_secs(5) });
```

An interval of zero, in either option, fails the open with `Error::InvalidArgument`, and one shorter
than 1 ms counts as 1 ms.

For tests and short-lived stores:

```rust
let store = Store::open_temporary()?;

// Or customize a temporary configuration first:
let cfg = Config::temporary().mode(Mode::MultiProcess);
let store = Store::open(&cfg)?;
```

## Store lifetime

`Store` is `Clone + Send + Sync` (`Arc`-backed). Handles opened over the same files share their
contents and listeners, and the first opener's configuration wins.

- Closing is explicit via `store.close()?`. Closing one handle closes every handle over the same
  files in this process so the store can be removed or restored over.
- A closed store remains usable: reads return `None`, writes return `false`, `keys()` is empty,
  and fallible operations return `Err(Error::StoreIsClosed)`. Closing twice is harmless.
- Dropping the last `Store` clone frees the C handle (`mhkv_store_destroy`) without closing
  the store's files.
- Calling `store.close()` or `store.suspend()` while the current thread holds an exclusive lock on
  the store returns `Err(Error::Locked)` without calling C.

## Values and writes

MMKV records no types, so a value is read by naming its type (`store.get::<T>(key)` or via type
inference). A missing key returns `None`, distinct from a stored zero, `false`, or empty value:

| Rust read type | Accepted write types |
| --- | --- |
| `bool` | `bool` |
| `i32`, `u32`, `i64`, `u64` | `i32`, `u32`, `i64`, `u64` |
| `f32`, `f64` | `f32`, `f64` |
| `String` | `&str`, `String` |
| `Vec<u8>` | `&[u8]`, `[u8; N]`, `Vec<u8>` |
| `Vec<String>` | `&[&str]`, `[&str; N]`, `&[String]`, `Vec<String>` |
| `Number<T>` (`i32`/`u32`/`i64`/`u64` stored as `f64` for JS interop) | `Number<T>` |

`store.value_size(key)` reports the byte length of a stored string or byte slice without reading
it, and `store.get_bytes_into(key, &mut buf)` reads bytes into an existing buffer.

Custom types implement `ReadValue` and `WriteValue` using `ValueReader` and `ValueWriter`:

```rust
use mhkv::{ReadValue, ValueReader, ValueWriter, WriteValue};

#[derive(Debug, PartialEq)]
enum Theme { Light, Dark }

impl ReadValue for Theme {
    fn read(reader: &ValueReader<'_>) -> Option<Self> {
        match reader.string()?.as_str() {
            "light" => Some(Self::Light),
            "dark" => Some(Self::Dark),
            _ => None,
        }
    }
}

impl WriteValue for Theme {
    fn write(&self, writer: &mut ValueWriter<'_>) -> bool {
        writer.set_str(match self { Self::Light => "light", Self::Dark => "dark" })
    }
}
```

Writes return `bool` rather than panicking or returning an `Error`: `false` means the store
refused the write (empty key, read-only, suspended, closed, over `item_size_limit`, invalid
`NaN` expiry, or an interior NUL byte in a key or string).

## Expiry

`Expiry` is an opaque `Copy` value passed explicitly on writes via `set_with_expiry` /
`set_key_with_expiry` / `set_converted_with_expiry` (never silently defaulted on a write other
than using the store's configured `default_expiry`):

```rust
use std::time::{Duration, SystemTime};
use mhkv::Expiry;

store.set_with_expiry("otp", "123456", Expiry::after(Duration::from_secs(30)));
store.set_with_expiry("token", "abc", Expiry::at(SystemTime::now() + Duration::from_secs(600)));
store.set_with_expiry("jwt", "xyz", Expiry::at_unix_seconds(1_893_456_000.0));
store.set_with_expiry("pinned", "keep", Expiry::NEVER);
```

Check `store.is_expiry_enabled()` and rewrite back to the non-expiring format (for
`react-native-mmkv` compatibility) with `store.disable_expiry()?`.

## Typed keys and converters

Typed keys pair a name with a value type and can be declared as `const` items or constructed
dynamically with `::owned(...)`:

```rust
use mhkv::{DefaultKey, Key};

const USERNAME: Key<String> = Key::new("username");
const VOLUME: DefaultKey<f64> = DefaultKey::new("volume", 0.5);
const THEME: DefaultKey<String> = DefaultKey::from_fn("theme", || "light".into());

store.set_key(&USERNAME, "blob");
let name: Option<String> = store.get_key(&USERNAME);
let vol: f64 = store.get_key(&VOLUME);
store.update_key(&VOLUME, |v| *v = (*v + 0.1).min(1.0));
```

`store.contains`, `store.remove`, and `store.subscribe_key` accept both `&str` and typed keys.

Values of user-defined types go through a caller-chosen `Converter<T>` (`TextConverter` for UTF-8
formats like `serde_json`, `BytesConverter` for binary formats like `postcard` or `bincode`, or a
custom `Converter` implementation):

```rust
use mhkv::{ConvertedKey, DefaultConvertedKey, TextConverter};

let json = TextConverter::new(serde_json::to_string, serde_json::from_str);
let settings_key = ConvertedKey::new("settings", json);

store.set_key(&settings_key, &settings)?;
let loaded: Option<Settings> = store.get_key(&settings_key)?;
```

## Errors

Every non-`MHKV_OK` status maps to a variant of the `#[non_exhaustive]` `Error` enum,
carrying the underlying status via `err.status()` and `err.status_code()`:

```rust
use mhkv::{Directory, Error};

match Directory::new("/var/lib/app/mmkv").remove_store("session") {
    Ok(removed) => println!("removed: {removed}"),
    Err(Error::StoreIsOpen) => eprintln!("close the store first"),
    Err(err) => return Err(err),
}
```

## Exclusive lock

No bare lock/unlock pair is exposed. Exclusive access is scoped either to a `!Send + !Sync` RAII
`ExclusiveGuard` (so the compiler statically prevents moving it across threads or across `.await`
points on a multi-threaded runtime) or to a closure:

```rust
if let Some(guard) = store.lock() {
    let n = guard.get::<i64>("launches").unwrap_or(0);
    guard.set("launches", n + 1);
}

store.with_lock(|s| {
    let n = s.get::<i64>("launches").unwrap_or(0);
    s.set("launches", n + 1);
});
```

Both return `None` when the store is suspended or closed. Recursive nesting on the same OS thread
is supported, and change listeners receive one coalesced batch when the outermost lock is
released. `guard.unlock()?` releases explicitly and reports `Error::LockThreadMismatch` if the
underlying unlock failed.

## Change listeners, subscriptions, and streams

```rust
use mhkv::{ChangeKind, WholeStoreReason};

let sub = store.subscribe(|batch| match batch.kind() {
    ChangeKind::LocalKeys(keys) => println!("changed here: {keys:?}"),
    ChangeKind::ExternalKeys(keys) => println!("changed elsewhere: {keys:?}"),
    ChangeKind::WholeStore(WholeStoreReason::Closed) => println!("closed"),
    ChangeKind::WholeStore(reason) => println!("anything may have changed: {reason:?}"),
});
// Dropping `sub` cancels it automatically; call `sub.cancel()` early or `sub.detach()` to keep it.
```

- `batch.kind()` says what changed: keys one operation set or removed here, keys another process
  did, or a change that may have touched any key, with its `WholeStoreReason` (`ExternalChange`,
  `Resumed`, `RestoredFromBackup`, or `Closed`). `batch.keys()` and `batch.is_external()` answer
  for every kind, and a whole-store change has no keys.
- `batch.has_change_candidate(key)` and `batch.has_change_candidates_under(prefix)` (or
  `has_change_candidates_under_with_separator`) say whether a batch may have changed a key or
  anything under a prefix, which a whole-store change always may.
- A batch reads from its store: `batch.get`, `batch.get_key`, and `batch.get_converted`.
- While it has listeners, a multi-process store watches for changes made by other processes by
  itself, and tells of them on a thread of its own. `Config::external_changes` says how.
- Narrow with `subscribe_key`, `subscribe_under`, and `subscribe_under_with_separator`.
- Follow a key's value (immediately plus on each change) with `observe`, `observe_converted`, or
  `observe_key`.
- Iterate with `store.changes()` or `store.values` / `store.values_for`. A consumer of `values` that
  falls behind skips to the newest value. One of `changes()` misses no key: waiting batches merge
  into one of local keys, one of external keys, and one whole-store batch per reason, in the order
  the first of each came. A waiting whole-store batch takes the place of waiting external keys. Both implement blocking `Iterator` in core
  and `futures_core::Stream` when the `stream` feature is enabled.

## Directories, backups, maintenance, and suspension

```rust
use mhkv::{Directory, Encryption, Mode, Store};

let dir = Directory::new("/var/lib/app/mmkv");
let store = Store::open(&dir.config(Mode::MultiProcess).id("session"))?;

dir.contains_store("session");
dir.is_store_valid("session");
store.back_up("/var/backups/mmkv")?;
store.restore("/var/backups/mmkv")?;
dir.back_up_all_stores("/var/backups/mmkv")?;
dir.restore_all_stores("/var/backups/mmkv")?;

store.trim();
store.release_memory();
store.sync()?;
store.rekey(&Encryption::aes256("new-key"))?;
store.suspend()?;
store.resume();
store.close()?;
dir.remove_store("session")?;
```

## Logging and integrity failures

```rust
use mhkv::logging::{self, LogLevel};

logging::set_minimum_level(LogLevel::Info);
logging::set_handler(|msg| {
    eprintln!("[{:?}] {} ({}:{})", msg.level, msg.text, msg.file, msg.line);
});
// Or with the `log` feature enabled:
// logging::bridge_to_log();

let sub = mhkv::subscribe_to_integrity_failures(|failure| {
    eprintln!("corrupt store {}: {:?}", failure.id, failure.kind);
});
```

Both callbacks run while MMKV holds the store's lock and must not read or write any store.

## Threads and callbacks

- `Store`, `Directory`, `Config`, `Expiry`, `Encryption`, `Subscription`, `ChangeBatch`, and
  typed keys are `Send + Sync`.
- `ChangeBatch` copies its keys before the C callback returns.
- Callback contexts are kept alive until MMKV invokes their C `release` function, not merely
  until `cancel()`.
- Panics inside callbacks are caught with `std::panic::catch_unwind` before returning to C so
  they never unwind across FFI.

## Departures from `BINDINGS.md`

[`BINDINGS.md`](../BINDINGS.md) lists recommendations ("should") where each binding chooses its
own idiom. This binding departs from three of them:

- **No UI or reactive framework integration.** Rust has no single dominant UI framework;
  `observe_key` and `Values` (with `futures_core::Stream` under the `stream` feature) provide the
  primitives any UI layer can build on.
- **No properties or property delegates.** Rust has no properties; typed `Key` / `DefaultKey` /
  `ConvertedKey` / `DefaultConvertedKey` values paired with `Store::get_key` and `Store::set_key`
  serve this role.
- **No named or default function arguments.** Rust uses builder methods on `Config` and explicit
  `*_with_expiry` variants (`set_with_expiry`, `set_key_with_expiry`, `update_with_expiry`)
  instead of optional parameters.
