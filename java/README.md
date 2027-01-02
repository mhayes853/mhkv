# mhkv for Java

Use the same MMKV files from Java 17, [Kotlin](../kotlin) and [Swift](../README.md).
Java and Kotlin share [mhkv-jni](../jvm/mhkv-jni), including its native library and ABI check.
The Java core uses only the JDK and that bridge.

```java
import io.github.mhayes853.mhkv.java.*;
import java.nio.file.Path;

public class Example {
  static final DefaultedKey<Integer> LAUNCHES = Key.ofInt("launches", 0);

  public static void main(String[] args) {
    try (var store = MMKVStore.open(Path.of("data").toAbsolutePath(), Mode.SINGLE_PROCESS)) {
      if (!store.update(LAUNCHES, n -> n + 1)) {
        throw new IllegalStateException("Could not save launch count");
      }
      System.out.println("Launch " + store.get(LAUNCHES));
      System.out.println(store.getStringOrDefault("username", "Guest"));
    }
  }
}
```

## Installation

Build from a checkout on Linux x86-64 or macOS arm64. Each build packages native libraries
for its own host. The artifacts are available locally until the first release.

```sh
cd jvm
./gradlew publishJavaBindingsToMavenLocal
```

The build needs JDK 17 or later, a C compiler (`cc` or `$CC`) and Swift 6.3. It invokes
[build-c-library.sh](../Scripts/build-c-library.sh). To reuse a build, set `MHKV_LIB_DIR`
to the directory containing the shared library and header from that script. The JNI jar
includes the Swift runtime on Linux. macOS supplies its own. Applications need only Java.

In the application's Gradle build, use Kotlin DSL as follows.

```kotlin
repositories {
  mavenLocal()
  mavenCentral()
}

dependencies {
  implementation("io.github.mhayes853:mhkv-java:0.1.0-SNAPSHOT")
}
```

## Opening and closing

```java
var config = MMKVConfiguration.builder(directory, Mode.MULTI_PROCESS)
    .id("preferences")
    .encryption(Encryption.aes256(keyBytes))
    .externalChanges(ExternalChanges.MANUAL)
    .build();
try (var store = MMKVStore.open(config)) {
  store.checkForExternalChanges();
}
```

The directory is a `Path`. Choose `MULTI_PROCESS` whenever another process uses the files.
Use `openTemporary()` for a fresh single-process store. The builder also controls read-only
access, initial capacity, item size, recovery, file protection, idle compaction, comparison
before writing and default expiry. Configuration is immutable and belongs to an open call.

Stores are thread-safe. Handles to the same files share the first opener's settings and
must agree on read-only access. **Closing one closes the shared store**, including handles
opened by Kotlin in the same JVM. Closing twice is safe. Closed handles read as empty and
writes return false. Open again for a new handle. A cleaner releases each native handle
when its Java object becomes unreachable.

## Values and keys

Choose the getter that matches the writer. MMKV has no type tags. For example, use
`getLong` for Swift's 64-bit `Int` and `getDouble` for a JavaScript number.

| Read with | Result | Write with |
| --- | --- | --- |
| `getBoolean` | `Optional<Boolean>` | `set(key, booleanValue)` |
| `getInt` | `OptionalInt` | `set(key, intValue)` |
| `getLong` | `OptionalLong` | `set(key, longValue)` |
| `getUInt` | `OptionalLong` | `setUInt(key, longValue)` |
| `getULong` | `Optional<BigInteger>` | `setULong(key, bigInteger)` |
| `getFloat` | `Optional<Float>` | `set(key, floatValue)` |
| `getDouble` | `OptionalDouble` | `set(key, doubleValue)` |
| `getString` | `Optional<String>` | `set(key, string)` |
| `getBytes` | `Optional<byte[]>` | `set(key, bytes)` |
| `getStrings` | `Optional<List<String>>` | `set(key, strings)` |

An empty optional distinguishes absence from zero or an empty value. Each getter has an
`OrDefault` variant, such as `getIntOrDefault("count", 0)`. Writes return false on rejection,
including unsigned values outside their 32-bit or 64-bit range. Keys and string-list entries
cannot contain NUL. A single string value can.

Use `count()`, `keys()`, `contains(key)` and `valueSize(key)` to inspect a store.
`keysUnder("user")` includes `user` and descendants such as `user.name`. Supply a second
argument to change the separator from a dot. Use `remove`, `removeAll(keys)`, `removeUnder`
or `clear()` to delete entries, and `importAll(source)` to copy another store's values.

Typed keys belong in application code. A default is returned on a missing read without
writing it to disk.

```java
var name = Key.ofString("user.name");
var volume = Key.ofDouble("volume", 0.5);
Optional<String> username = store.get(name);
String displayName = store.getOrDefault(name, "Guest");
double current = store.get(volume);
boolean saved = store.set(volume, 0.8);
```

For a custom type, map a built-in converter with a decoder and an encoder.

```java
var id = Key.of("user.id", Converter.STRING.map(UUID::fromString, UUID::toString));
store.set(id, UUID.randomUUID());
Optional<UUID> saved = store.get(id);
```

### Optional serialization modules

Add the desired artifact under the same group and version as the core. Import the converter
from the corresponding subpackage of `io.github.mhayes853.mhkv.java`.

| Artifact | Converter | On disk |
| --- | --- | --- |
| `mhkv-java-gson` | `gson.GsonConverter.of(gson, User.class)` | JSON string |
| `mhkv-java-jackson` | `jackson.JacksonConverter.of(mapper, User.class)` | JSON string |
| `mhkv-java-protobuf` | `protobuf.ProtobufConverter.of(User.parser())` | Protobuf bytes |

Pass the result to `Key.of("user", converter)`. For generic types, Gson accepts a
`TypeToken<T>` and Jackson 2 a `TypeReference<T>`. Supply the serializer configured by your
application. Conversion failures propagate, with checked exceptions wrapped in
`ConversionException`. A default never masks a failed decode.

## Expiry and exclusive access

```java
store.set("session", token, Expiry.after(Duration.ofMinutes(10)));
store.set("deadline", value, Expiry.at(instant));
store.update(LAUNCHES, Expiry.NEVER, n -> n + 1);
```

Omitting expiry uses the store's default, initially `Expiry.NEVER`. The builder's
`defaultExpiry` applies to future writes. Enabling expiry changes the file format.
Call `disableExpiry()` before sharing the file with a reader that lacks expiry support.

`update` reads and writes under one exclusive lock. With a plain `Key<T>` the transform
receives an `Optional<T>` and returning empty removes the key. With a `DefaultedKey<T>`
it receives and returns `T`.

```java
Optional<Boolean> saved = store.tryWithExclusiveLock(s -> {
  int next = s.getIntOrDefault("version", 0) + 1;
  return s.set("version", next) && s.set("author", displayName);
});
```

An empty result means the store was closed or suspended and the block was skipped.
`withExclusiveLock` and its void counterpart `runWithExclusiveLock` always invoke the block,
even when the store rejects access. Keep work synchronous on the calling thread. Nested
writes form one change batch when the outermost block exits. Earlier writes survive a
later failure. Exceptions are rethrown after leaving native code.

## Changes and values

```java
try (var subscription = store.subscribeUnder("user", batch -> {
  if (batch.hasChangeCandidate(name)) {
    System.out.println(batch.get(name).orElse("Guest"));
  }
})) {
  store.set(name, "Ada");
}
```

`subscribe` accepts a listener alone or a string or typed key and a listener. `observe`
delivers the current typed value immediately and again on candidate changes. The returned
`Subscription` uses `AutoCloseable.close()` for cancellation, including inside the callback.
Closing twice is safe. A listener stays active if you drop the subscription. Closing the store
through any handle releases its native subscriptions and delivers the final close batch.
Process-wide integrity listeners require an explicit close, as shown below.

Callbacks run on the thread that made or detected the change.
Exceptions in native callbacks go to that thread's uncaught exception handler.

Each operation delivers a `ChangeBatch.LocalKeys`, `ExternalKeys` or `WholeStore`.
The last carries a reason such as `RESUMED`, `CLOSED`, `RESTORED_FROM_BACKUP` or
`EXTERNAL_CHANGE`. Check `isExternal()` and `hasChangeCandidatesUnder(prefix)` as needed.
Keys are copied before delivery. A retained batch reads the store's **current** values.
For multi-process stores, use the default external observation, notifications, polling or
manual `checkForExternalChanges()`. Use `suspend()` and `resume()` to pause and resume access.

### Change transports

Notifications between processes can travel over your own channel, such as a socket, instead
of the operating system's:

```java
final class SocketTransport implements ChangeTransport {
  @Override public void send(byte[] message) { socket.write(message); }

  @Override public AutoCloseable receive(Consumer<byte[]> onMessage) {
    var reader = socket.addReader(onMessage);
    return () -> socket.removeReader(reader);
  }
}

var configuration = MMKVConfiguration.builder(directory, Mode.MULTI_PROCESS)
    .externalChanges(ExternalChanges.transport(new SocketTransport()))
    .build();
```

Processes must still share the store's files. Messages hold no keys or values, and losing or
delaying one is harmless: reads and writes look for changes anyway, and only listeners hear of
them later. Every process sharing the store needs a transport that reaches the others. Pass a
polling interval as the second argument to also notice writers that have none.

`send` runs on the writing thread or a background one. Return quickly, and do not write to the
store. Messages are received while the store has listeners and is open.

### Java Flow

```java
Flow.Publisher<ChangeBatch> changes = store.changes();
Flow.Publisher<Optional<String>> names = store.values(name);
Flow.Publisher<Double> volumes = store.values(volume);
var profile = store.values(List.of(name, volume),
    s -> new Profile(s.getOrDefault(name, "Guest"), s.get(volume)));
```

Use `java.util.concurrent.Flow` directly or through your UI framework's adapter. Each
subscriber has an independent listener. Request positive demand with `request(n)` and call
`cancel()` when done. Signals after subscription are serialized on the common fork/join pool.
A nonpositive request terminates with `onError`.

By default, pending change batches merge as in Swift. Local and external keys accumulate
separately in first-seen order. A whole-store event supersedes pending external keys and
only one event per reason is kept. To choose a different tradeoff, pass
`BufferingPolicy.bufferingNewest(n)`, `bufferingOldest(n)` or `unlimited()` to `changes`.
Unlimited buffering can grow without bound. On close, pending changes drain as requested
before completion.

Value publishers read the latest snapshot under one lock when demand arrives. Intermediate
values may be skipped. Suspension pauses reads and closing completes the publisher.

## Maintenance, errors and diagnostics

Use `store.backUp(destination)` and `store.restore(source)` with a separate
`MMKVDirectory`. A directory wraps a `Path` and supports `containsStore`, `isStoreValid`,
`backUpStore`, `restoreStore` and `removeStore` by id, plus `backUpAllStores`,
`restoreAllStores` and `removeAllStores`. Close stores before removing them.

`byteSize()` and `usedByteSize()` report file and used space. Use `trim()` to shrink the
file, `releaseMemory()` to release cached data and `sync()` to flush. `rekey(encryption)`
changes the key or decrypts with `Encryption.NONE`. Operations returning a native error
status throw `MMKVException` with a typed `status()` and the original integer `code()`.

```java
MMKVLog.useLogger(System.getLogger("mhkv"));
MMKVLog.setMinimumLevel(MMKVLog.Level.WARNING);
try (var failures = MMKVStore.subscribeToIntegrityFailures(
    failure -> System.err.println(failure.storeId() + " " + failure.kind()))) {
  // Open and use stores here.
} finally {
  MMKVLog.setHandler(null);
}
```

Logging and integrity callbacks are process-wide and can run under native locks.
Never access a store from either callback.

## Tests

Run from `jvm/`. The second command also checks encrypted and unencrypted files in both
directions with Swift. The Java suite checks live observation across Java and Kotlin handles.

```sh
./gradlew checkJavaBindings
../Scripts/test-binding-interop.sh written-by-java ./gradlew checkJavaBindings
```
