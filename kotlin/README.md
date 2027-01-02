# mhkv

Kotlin bindings for [mhkv](https://github.com/mhayes853/mhkv), a Swift implementation of
[MMKV](https://github.com/Tencent/MMKV), Tencent's memory-mapped key-value store. They are a Kotlin
Multiplatform library for the JVM and Kotlin/Native, with one API on both. They reach the store
through the C interface of the Swift package, so a store written from Kotlin can be read from Swift,
and from an app that uses [react-native-mmkv](https://github.com/mrousavy/react-native-mmkv),
without converting any data.

```kotlin
import io.github.mhayes853.mhkv.*

object Keys {
  val username = Key.string("username")
  val volume = Key.double("volume", default = 0.5)
}

fun main() {
  MMKVStore.open(MMKVDirectory("/var/lib/app/mmkv"), Mode.SingleProcess).use { store ->
    store[Keys.username] = "blob"
    store[Keys.username] // "blob"
    store[Keys.volume] // 0.5, until a volume is stored

    store.set("launches", 1)
    store.getInt("launches") // 1
    store.getInt("missing") // null
  }
}
```

## Installation

Nothing is published yet. Build the library from a checkout of this repository, into the Maven
repository of your own machine:

```sh
cd jvm
./gradlew publishKotlinBindingsToMavenLocal
```

Then depend on it:

```kotlin
repositories {
  mavenLocal()
  mavenCentral()
}

kotlin {
  sourceSets {
    commonMain.dependencies {
      implementation("io.github.mhayes853:mhkv:0.1.0-SNAPSHOT")
      implementation("io.github.mhayes853:mhkv-coroutines:0.1.0-SNAPSHOT") // optional: flows
      implementation("io.github.mhayes853:mhkv-serialization:0.1.0-SNAPSHOT") // optional: @Serializable values
    }
  }
}
```

`mhkv` depends on nothing but Kotlin's standard library.

The build needs a Swift 6.3 toolchain on `PATH`, a C compiler as `cc` or `$CC`, and Java 17 or
later. It runs [`Scripts/build-c-library.sh`](../Scripts/build-c-library.sh), which builds the
library that every binding uses. The result carries the Swift runtime on Linux, and macOS provides its own, so a
program that uses the library needs no Swift. To build where there is no Swift, set `MHKV_LIB_DIR` to
a directory that holds what that script built, both with `--static` and without.

| Target | Status |
| --- | --- |
| JVM on Linux x86-64, Java 11 or later | Built and tested |
| JVM on macOS arm64, Java 11 or later | Built and tested |
| Kotlin/Native `linuxX64` | Built and tested |
| Kotlin/Native `macosArm64` | Built and tested |
| Android, iOS, Kotlin/JS, Kotlin/Wasm | Not yet |

A machine builds only what is for itself. A jar built on Linux runs on Linux, and does not hold the
library for macOS.

On Linux, a program needs glibc, and on the JVM also `libstdc++`, which most machines have.

On the JVM, the jar of `mhkv-jni`, which `mhkv` brings with it, holds two shared libraries. They are
copied into the system's temporary directory and loaded from there when the package is first used.
For a program that may not run files from that directory, unpack them and name the directory they
are in with the system property `mhkv.library.path`. Java 24 and later print a warning when a
library is loaded this way, unless the program is started with `--enable-native-access=ALL-UNNAMED`.

## Opening a store

A store is a pair of files, named after its identifier, in a directory. Nothing is configured
globally:

```kotlin
val store = MMKVStore.open(MMKVDirectory("/var/lib/app/mmkv"), Mode.MultiProcess) {
  id = "session"
  encryption = Encryption.aes256(key)
  defaultExpiry = Expiry.after(1.hours)
}
```

The mode has no default, because the wrong choice loses writes. `Mode.SingleProcess` is for a store
that nothing else has open. `Mode.MultiProcess` is for one that another process, or another copy of
MMKV in this process, may have open: each operation then takes a file lock and picks up the other
side's changes.

The other options are `isReadOnly`, `expectedCapacity`, `compaction`, `recovery`, `fileProtection`,
`compareBeforeSet`, `itemSizeLimit` and `externalChanges`. `MMKVConfiguration` documents them, and is
the same options as a value:

```kotlin
val configuration = MMKVConfiguration(directory, Mode.SingleProcess) { id = "session" }
val session = MMKVStore.open(configuration)
val logs = MMKVStore.open(configuration.copy { id = "logs" })
```

`MMKVStore.openTemporary()` opens an empty store in a new temporary directory, for a test.

Opening the same store twice in a process gives two `MMKVStore`s over the same open files. They share
their contents and listeners, and the configuration of the first to be opened wins.

## Closing a store

`MMKVStore` is `AutoCloseable`. Closing one waits for the operations other threads have under way, and
closes every `MMKVStore` over the same files in this process.

A closed store can still be called: its reads find nothing, and its writes return `false`. A store
that is never closed stays open for as long as the process runs. Its memory outside of Kotlin's heap
is released with the last `MMKVStore` that refers to it, but its files are not.

## Values

| Kotlin | Read | Swift |
| --- | --- | --- |
| `Boolean` | `getBoolean` | `Bool` |
| `Int` | `getInt` | `Int32` |
| `UInt` | `getUInt` | `UInt32` |
| `Long` | `getLong` | `Int64`, `Int` |
| `ULong` | `getULong` | `UInt64`, `UInt` |
| `Float` | `getFloat` | `Float` |
| `Double` | `getDouble` | `Double` |
| `String` | `getString` | `String` |
| `ByteArray` | `getBytes` | `[UInt8]`, `Data` |
| `List<String>` | `getStrings` | `[String]` |

A read returns `null` for a key that has no value, which is never what a stored zero or empty value
reads as. A store does not record the type of a value, so read a key as the type it was written as.
Note that a Swift `Int` is a Kotlin `Long`.

JavaScript reads only one type of number, which is `Double`. Store an integer that react-native-mmkv
shares with `Converter.intNumber` or `Converter.longNumber`.

## Writes

`set` returns whether the store took the value, and does not throw. It returns `false` for an empty
key, for a store that is read-only, suspended or closed, and for a key and value larger than
`itemSizeLimit`:

```kotlin
if (!store.set("draft", text)) showWarning("The draft was not saved.")
```

`store[key] = value`, with a typed key, does the same and drops the result. A key cannot contain
U+0000, nor can a string of a list, and one that does throws an `IllegalArgumentException`.

## Errors

What can fail for a reason worth telling apart throws an `MMKVException`. Its `status` is one of the
constants of an enum, and its `code` is the number the library reported:

```kotlin
try {
  MMKVStore.open(directory, Mode.SingleProcess) { encryption = Encryption.aes256(key) }
} catch (error: MMKVException) {
  if (error.status == MMKVException.Status.WrongEncryptionKey) askForAnotherKey()
}
```

## Keys

Functions that take a string always work. A `Key` pairs a name with a type, and with a default if it
has one, so that every use of it agrees:

```kotlin
object Settings {
  val username = Key.string("username") // reads as String?
  val volume = Key.double("volume", default = 0.5) // reads as Double
  val theme = Key.enum("theme", default = Theme.Light)
  fun draft(id: Int) = Key.string("drafts.$id")
}

store[Settings.volume] = 0.8
store[Settings.username] = null // removes it
store.update(Settings.volume) { it / 2 } // reads and writes with nothing in between
store.set(Settings.draft(1), "Hello", expiry = Expiry.after(1.hours))
```

A key can also be read and written as a property:

```kotlin
class Preferences(store: MMKVStore) {
  var username by store.property(Settings.username)
  var volume by store.property(Settings.volume)
}
```

The keys of a store are a set, copied from it when you ask:

```kotlin
"username" in store
store.count
store.keys()
store.keysUnder("drafts") // "drafts" and "drafts.1", and not "draftsman"
store.remove("username")
store.removeUnder("drafts")
store.clear()
```

## Values of your own types

A `Converter` says how a type is stored. `map` makes one from a converter for a type that a store
holds:

```kotlin
val userIdConverter = Converter.string.map(::UserId, UserId::value)
val userId = Key("userId", userIdConverter)
```

`mhkv-serialization` makes one from any format of kotlinx.serialization, which you choose:

```kotlin
@Serializable
data class Profile(val name: String, val visits: Int)

val profile = Key.serializable<Profile>("profile", Json) // stored as a string
val cached = Key.serializable("cached", Cbor, default = Profile("nobody", 0)) // stored as bytes
```

What a converter throws is thrown by the read or write, even for a key with a default. A default is
for a key that has no value, and would otherwise hide one that is damaged.

## Expiring values

```kotlin
store.set("otp", "123456", expiry = Expiry.after(30.seconds))
store.set("offer", "10%", expiry = Expiry.at(deadline))
```

A write without an expiry has the store's `defaultExpiry`, which is `Expiry.Never` unless its
configuration says otherwise. An expired key reads as missing, and listeners are not told when that
happens. The first write that expires changes the format of the store's file to one that
react-native-mmkv does not read. `disableExpiry()` changes it back.

## The exclusive lock

`withExclusiveLock` runs a block with nothing else able to read or write the store: no other thread
and, for a multi-process store, no other process. Listeners are told about everything the block
changed once it returns, together.

```kotlin
store.withExclusiveLock {
  it.set("width", 10)
  it.set("height", 20)
}
```

As in Swift, the block always runs. If the store is suspended or closed, it runs without the lock, and
its writes return `false`. `withExclusiveLockOrNull` returns `null` in that case, and does not run the
block:

```kotlin
val area = store.withExclusiveLockOrNull {
  (it.getInt("width") ?: 0) * (it.getInt("height") ?: 0)
}
```

The lock belongs to a thread, so the block cannot suspend, and calling a `suspend` function in it does
not compile. A virtual thread stays on its carrier thread for the length of the block.

## Changes

```kotlin
val subscription = store.subscribe { batch ->
  when (batch) {
    is ChangeBatch.LocalKeys -> println("changed here: ${batch.keys}")
    is ChangeBatch.ExternalKeys -> println("changed by another process: ${batch.keys}")
    is ChangeBatch.WholeStore -> println("anything may have changed: ${batch.reason}")
  }
}

store.subscribe("username") { batch -> println(batch.store.getString("username")) }
store.subscribe(Settings.volume, Settings.theme) { batch -> println(batch.keys) }
store.subscribeUnder("drafts") { batch -> println(batch.keys) }
store.observe(Settings.volume) { volume -> println(volume) } // now, and after each change

subscription.close()
```

A listener is told once for each operation, on the thread that made or noticed the change, and may use
the store. `batch.hasChangeCandidate(key)` and `batch.hasChangeCandidatesUnder(prefix)` say whether a
key may have changed, which every key may have after a change to the whole store.

`Subscription` is `AutoCloseable`. Call `close()` to stop listening, or scope the listener to a block
with `use { }`. Closing twice is harmless. If you drop the subscription, the listener stays active
until the store closes. The final close batch releases the native subscription even when a
different handle closes the store. Process-wide integrity failure subscriptions need an explicit
`close()` or `use { }` since they belong to no single store.

What a listener throws does not reach the write that called it. It goes where an exception that nothing
catches does. On the JVM that is the thread's `UncaughtExceptionHandler`. On Kotlin/Native it is the
hook of `setUnhandledExceptionHook`, and the program ends if there is none.

### Flows

`mhkv-coroutines` follows a store as a `Flow`:

```kotlin
store.changes().collect { batch -> println(batch.keys) }

val theme: StateFlow<Theme> = store.values(Settings.theme)
  .stateIn(scope, SharingStarted.Eagerly, store[Settings.theme])

// Read together, so neither is ever seen without the other.
store.values(Settings.username, Settings.volume) { it[Settings.username] to it[Settings.volume] }
```

`changes()` misses nothing, unless `conflate()` or a `buffer` that drops batches is applied to it.
`values()` emits the latest value to a collector that falls behind, and nothing while the store is
suspended. Both complete when the store is closed.

### Change transports

A multi-process store hears of the writes of other processes from the operating system. They can go
over something else, such as a socket, where that does not reach:

```kotlin
class SocketTransport(private val socket: Socket) : ChangeTransport {
  override fun send(message: ByteArray) = socket.write(message)

  override fun receive(onMessage: (message: ByteArray) -> Unit): AutoCloseable {
    val reader = socket.addReader(onMessage)
    return AutoCloseable { socket.removeReader(reader) }
  }
}

val store = MMKVStore.open(directory, Mode.MultiProcess) {
  externalChanges = ExternalChanges.transport(SocketTransport(socket))
}
```

The processes still have to share the store's files. A message holds no keys or values, and one that is
lost or late does no harm: reads and writes look for changes anyway, so only listeners hear of a change
later. Every process that shares the store needs a transport that reaches the others. A writer that has
none is only noticed by polling, which `ExternalChanges.transport(transport, pollingEvery = 1.seconds)`
adds.

`send` runs on the thread that wrote or on a background one. It should return quickly, and must not
write to the store. Messages are received while the store has a listener and is not closed.

## Directories and backups

```kotlin
val directory = MMKVDirectory("/var/lib/app/mmkv")
val backups = MMKVDirectory("/var/lib/app/backups")

directory.containsStore("session")
directory.isStoreValid("session")
directory.removeStore("session")
directory.backUpAllStores(to = backups)
directory.restoreStore("session", from = backups)

store.backUp(to = backups)
store.restore(from = backups)
```

A store that is open cannot be removed, or restored over by its directory. Close it first, or call
`restore` on the store itself.

A store also has `trim`, `releaseMemory`, `sync`, `rekey`, `byteSize` and `usedByteSize`, and
`suspend` and `resume` for a multi-process store on iOS. `suspend` is not about coroutines.

## Logging and integrity failures

The library logs warnings and errors to standard error, unless it is given a handler:

```kotlin
MMKVLog.minimumLevel = MMKVLog.Level.Info // null logs nothing
MMKVLog.handler = { message -> logger.log(message.text) }

MMKVStore.subscribeToIntegrityFailures { failure -> report(failure.storeId, failure.kind) }
```

Both are called while the library holds a store's lock, so neither may use a store.

## Threads

Everything here can be used from any thread. A write from one thread is seen by the next read from any
other. Operations take a lock, and may wait for another thread or process, so call a store that others
keep busy from `Dispatchers.IO` rather than from a thread that must not wait.

## Departures from BINDINGS.md

[`BINDINGS.md`](../BINDINGS.md) recommends keeping Swift names. Kotlin uses `Subscription.close()`
for Swift's `MMKVSubscription.cancel()` so subscriptions and stores both work with `use { }`.

- **No integration with a UI framework.** `Flow.collectAsState()` turns `values()` into Compose state.
- **No Android, iOS, or JavaScript.** The API is written for them, and has nothing in it that they
  cannot provide.
- **No release.** There are no published artifacts, and no jar that holds the library for more than one
  platform.

Swift has two things that the C interface does not offer, so they are not here either: adaptive growth
of a store's file, and listing the stores in a directory.

## Developing

```sh
cd jvm
./gradlew checkKotlinBindings
```

This runs the Kotlin and JNI tests, including the common tests on the JVM and Kotlin/Native.

| Path | Contents |
| --- | --- |
| `mhkv/src/commonMain/kotlin/raw` | The raw layer: each function of `mhkv.h`, under its own name |
| `mhkv/src/commonMain/kotlin` | The API, which only uses the raw layer |
| `mhkv/src/jvmMain` | The raw layer over `mhkv-jni` |
| `mhkv/src/nativeMain` | The raw layer over cinterop |
| `../jvm/mhkv-jni` | The functions of `mhkv.h` in Java, over JNI |
| `mhkv-coroutines`, `mhkv-serialization` | The optional modules |
| `../jvm/buildSrc` | What the builds of the modules share, such as building the store |

`mhkv-jni` holds nothing of Kotlin's, so that a binding for Java can be written against it too. It is
published because `mhkv` needs it on the JVM, and is not meant to be used directly.

A test fails when `mhkv.h` gains a function, constant or status that the raw layer lacks. `-PtestJava=11`
runs the JVM tests on another version of Java. The tests that share stores with Swift do nothing
unless they run through this script, which needs Swift:

```sh
../Scripts/test-binding-interop.sh written-by-kotlin-jvm,written-by-kotlin-native ./gradlew checkKotlinBindings
```
