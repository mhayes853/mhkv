import MHKV
import WASILibc

final class Counter: @unchecked Sendable {
  var value = 0
}

/// Writes enough to grow and compact a store, reads it back from its files, then changes its key.
func smokeTestStore(encryption: MMKVConfiguration.Encryption?) throws(MMKVError) {
  var configuration = MMKVConfiguration.temporary()
  configuration.encryption = encryption
  configuration.compaction = .opportunistic
  try write(to: configuration)

  let store = try MMKVStore(configuration)
  expect(store.value(forKey: "name") == "Zoë ✨")
  expect(store.value(forKey: "key.299") == 1_799)
  expect(store.value(forKey: "tags") == ["a", "b"])
  expect(!store.contains("size"))
  expect(store.count == 302)

  try store.rekey(.aes256(key: "0123456789abcdef0123456789abcdef"))
  expect(store.value(forKey: "key.299") == 1_799)
  try store.rekey(nil)
  expect(store.value(forKey: "key.299") == 1_799)
}

private func write(to configuration: MMKVConfiguration) throws(MMKVError) {
  let store = try MMKVStore(configuration)
  let calls = Counter()
  let subscription = store.subscribe(forKey: "name") { _ in calls.value += 1 }
  store.set("Zoë ✨", forKey: "name")
  store.set(["a", "b"], forKey: "tags")
  store.set(3.5, forKey: "size")
  for i in 0..<2_000 {
    store.set(i, forKey: "key.\(i % 300)")
  }
  expect(calls.value == 1)
  expect(store.keys(underKey: "key").count == 300)

  subscription.cancel()
  store.set("Zoë ✨", forKey: "name")
  expect(calls.value == 1)

  expect(store.removeValue(forKey: "size"))
  try store.sync()
  store.close()
  expect(store.isClosed)
}

private enum Theme: String, MMKVValue {
  case light, dark
}

/// Calls the generic functions with each type a store holds, because Embedded Swift only compiles
/// a generic function where it is called.
func smokeTestValues() throws(MMKVError) {
  let store = try MMKVStore.temporary()
  func roundTrip<V: MMKVValue & Equatable>(_ value: V, line: Int = #line) {
    expect(store.set(value, forKey: "value"), line: line)
    expect(store.value(forKey: "value") == value, line: line)
  }
  roundTrip(true)
  roundTrip(Int32.min)
  roundTrip(Int64.min)
  roundTrip(UInt32.max)
  roundTrip(Float(0.1))
  roundTrip(Double.pi)
  roundTrip("")
  roundTrip([UInt8](0...255))
  roundTrip(["", "e\u{301}"])
  roundTrip(Theme.dark)
  roundTrip(Int.MMKVNumber(42))
  expect(store.value(forKey: "value") == 42.0)

  store.set("first", forKey: "\u{e9}")
  expect(store.value(forKey: "e\u{301}", as: String.self) == nil)
}

func smokeTestSeveralKeys() throws(MMKVError) {
  let store = try MMKVStore.temporary()
  let calls = Counter()
  let subscription = store.subscribe(forKeys: ["size.width", "size.height"], as: Double.self) {
    calls.value += $0.count
  }
  expect(store.set(["size.width": 3.0, "size.height": 4.0, "sizes": 1.0]))
  expect(calls.value == 2)
  expect(store.values(forKeys: ["size.width", "size.depth"]) == ["size.width": 3.0])
  subscription.cancel()

  let other = try MMKVStore.temporary(id: "other")
  expect(other.importAll(from: store) == 3)
  other.removeValues(underKey: "size")
  expect(other.keys == ["sizes"])
  other.removeAll()
  expect(other.keys.isEmpty)
  store.removeAll(where: { $0.hasPrefix("size.") })
  expect(store.count == 1)
}

extension MMKVStore.Key<String> {
  fileprivate static let username = Self("username")
}

extension MMKVStore.Key<Int> {
  fileprivate static let launches = Self("launches")
}

extension MMKVStore.DefaultedKey<Double> {
  fileprivate static let volume = Self("volume", default: 0.5)
}

func smokeTestTypedKeys() throws(MMKVError) {
  let store = try MMKVStore.temporary()
  let calls = Counter()
  let subscription = store.subscribe(for: .username) { username in
    calls.value += 1
    expect(username == nil || username == "blob")
  }

  store.withExclusiveLock { store in
    store.set("blob", for: .username)
    store.set(1, for: .launches)
  }
  expect(calls.value == 2)
  store.update(for: .launches) { launches in launches = (launches ?? 0) + 1 }
  expect(store.value(for: .username) == "blob")
  expect(store.value(for: .launches) == 2)

  expect(store.value(for: .volume) == 0.5)
  store.set(0.8, for: .volume)
  expect(store.value(for: .volume) == 0.8)
  subscription.cancel()
}

func smokeTestExpiry() throws(MMKVError) {
  let store = try MMKVStore.temporary()
  store.set("kept", forKey: "kept", expiry: .after(.seconds(60)))
  store.set("expired", forKey: "expired", expiry: .after(.seconds(1)))
  expect(store.isExpiryEnabled)
  expect(store.contains("expired"))
  sleep(2)
  expect(store.value(forKey: "kept") == "kept")
  expect(store.value(forKey: "expired", as: String.self) == nil)
}

func smokeTestBackup() throws(MMKVError) {
  let store = try MMKVStore.temporary()
  let backup = MMKVDirectory.temporary()
  store.set("before", forKey: "value")
  try store.backUp(to: backup)
  store.set("after", forKey: "value")
  expect(try store.restore(from: backup))
  expect(store.value(forKey: "value") == "before")
}

private struct CountingTransport: MMKVChangeTransport {
  let calls: Counter

  func send(_ message: [UInt8]) {
    self.calls.value += 1
  }

  func receive(_ onMessage: @escaping @Sendable ([UInt8]) -> Void) -> MMKVSubscription {
    self.calls.value += 1
    return MMKVSubscription {}
  }
}

/// A single-process store takes a transport and has no use for it, and WASI has no other stores.
func smokeTestChangeTransport() throws(MMKVError) {
  let calls = Counter()
  var configuration = MMKVConfiguration.temporary()
  configuration.externalChanges = .transport(CountingTransport(calls: calls))
  let store = try MMKVStore(configuration)
  let subscription = store.subscribe { _ in }
  store.set(1, forKey: "key")
  expect(calls.value == 0)
  subscription.cancel()
}
