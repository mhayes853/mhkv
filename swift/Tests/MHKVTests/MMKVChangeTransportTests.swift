import Foundation
import MHKV
import Testing

/// Stores that tell each other of their writes through a transport of the test's own.
///
/// A store holds a message back when it has just sent one, and syncing sends it.
@Suite
struct MMKVChangeTransportTests {
  // MARK: - Delivery

  @Test(arguments: [nil, MMKVConfiguration.Encryption.aes128(key: "secret")])
  func `A Listener Hears Of Writes, Removals And Rewrites`(
    encryption: MMKVConfiguration.Encryption?
  ) throws {
    let transport = TestTransport()
    let (ours, theirs) = try makeSharedStores(
      externalChanges: .transport(transport),
      encryption: encryption
    )
    let recorder = ChangeRecorder()
    let subscription = ours.subscribe(recorder.record)
    defer { subscription.cancel() }

    theirs.set("blob", forKey: "name")
    try theirs.sync()
    transport.deliver()
    #expect(recorder.batches == [[.externalKey("name")]])
    #expect(ours.value(forKey: "name", as: String.self) == "blob")

    theirs.removeValue(forKey: "name")
    try theirs.sync()
    transport.deliver()
    theirs.set("blob again", forKey: "name")
    theirs.trim()
    try theirs.sync()
    transport.deliver()
    #expect(recorder.all == externalChange("name", "name", "name"))
    #expect(ours.value(forKey: "name", as: String.self) == "blob again")
  }

  @Test func `A Lost Message Only Delays What A Listener Hears`() throws {
    let transport = TestTransport()
    let (ours, theirs) = try makeSharedStores(externalChanges: .transport(transport))
    let recorder = ChangeRecorder()
    let subscription = ours.subscribe(recorder.record)
    defer { subscription.cancel() }

    theirs.set(1, forKey: "lost")
    try theirs.sync()
    transport.discard()
    #expect(recorder.all.isEmpty)

    theirs.set(2, forKey: "delivered")
    try theirs.sync()
    transport.deliver()
    #expect(recorder.batches == [[.externalKey("lost"), .externalKey("delivered")]])

    theirs.set(3, forKey: "lost")
    try theirs.sync()
    transport.discard()
    #expect(ours.value(forKey: "lost", as: Int.self) == 3)
    #expect(recorder.all.last == .externalKey("lost"))
  }

  @Test func `A Repeated Message, Or One Of This Process, Reports Nothing New`() throws {
    let transport = TestTransport()
    let (ours, theirs) = try makeSharedStores(externalChanges: .transport(transport))
    let recorder = ChangeRecorder()
    let subscription = ours.subscribe(recorder.record)
    defer { subscription.cancel() }

    theirs.set(1, forKey: "theirs")
    try theirs.sync()
    transport.deliver(times: 3)
    #expect(recorder.all == externalChange("theirs"))

    ours.set(1, forKey: "ours")
    try ours.sync()
    transport.deliver(times: 3)
    #expect(recorder.all == [.externalKey("theirs"), .key("ours")])
  }

  /// Several threads write to both stores while the transport drops, repeats and reorders messages.
  @Test(.needsThreads) func `Stores Agree However Badly Messages Are Delivered`() async throws {
    let transport = TestTransport()
    let (first, second) = try makeSharedStores(externalChanges: .transport(transport))
    let seen = (ValueRecorder<[String]>(), ValueRecorder<[String]>())
    let subscriptions = [
      first.subscribe { seen.0.record($0.keys) },
      second.subscribe { seen.1.record($0.keys) }
    ]
    defer { subscriptions.forEach { $0.cancel() } }
    let keys = (0..<8).map { "key.\($0)" }

    await withTaskGroup(of: Void.self) { group in
      for (writer, store) in [first, second, first, second].enumerated() {
        group.addTask {
          for index in 0..<200 {
            store.set(writer * 1_000 + index, forKey: keys[(writer + index) % keys.count])
          }
        }
      }
      group.addTask {
        for _ in 0..<200 {
          transport.deliverBadly()
          await Task.yield()
        }
      }
    }
    // However many were lost, one message is enough to catch up.
    first.set(true, forKey: "done")
    second.set(true, forKey: "done")
    try first.sync()
    try second.sync()
    transport.deliver()

    for key in keys {
      #expect(first.value(forKey: key, as: Int.self) != nil)
      #expect(first.value(forKey: key, as: Int.self) == second.value(forKey: key, as: Int.self))
    }
    #expect(Set(seen.0.all.joined()) == Set(keys + ["done"]))
    #expect(Set(seen.1.all.joined()) == Set(keys + ["done"]))
  }

  @Test func `Polling Finds Writers That Send No Messages`() async throws {
    let (ours, theirs) = try makeSharedStores(
      externalChanges: .transport(TestTransport(), pollingEvery: .milliseconds(10)),
      secondExternalChanges: .manual
    )
    var values = ours.values(forKey: "volume", as: Double.self).makeAsyncIterator()
    #expect(await values.next() == .some(nil))

    theirs.set(0.5, forKey: "volume")
    #expect(await values.next() == .some(0.5))
  }

  // MARK: - Messages

  @Test func `A Message Is For The Stores Of One Identifier`() throws {
    let transport = TestTransport()
    let (ours, theirs) = try makeSharedStores(externalChanges: .transport(transport))
    let other = try makeStore(
      id: "other",
      mode: .multiProcess,
      externalChanges: .transport(transport)
    )
    let recorder = ChangeRecorder()
    let subscription = ours.subscribe(recorder.record)
    defer { subscription.cancel() }

    theirs.set(1, forKey: "key")
    try theirs.sync()
    transport.discard()
    other.set(1, forKey: "key")
    try other.sync()
    transport.deliver()
    #expect(recorder.all.isEmpty)
    #expect(ours.value(forKey: "key", as: Int.self) == 1)
  }

  @Test(arguments: [[], [1], [2, 0, 0], [UInt8](repeating: 7, count: 17)])
  func `A Message In An Unknown Format Makes A Store Look For Changes`(message: [UInt8]) throws {
    let transport = TestTransport()
    let (ours, theirs) = try makeSharedStores(externalChanges: .transport(transport))
    let recorder = ChangeRecorder()
    let subscription = ours.subscribe(recorder.record)
    defer { subscription.cancel() }

    theirs.set(1, forKey: "key")
    try theirs.sync()
    transport.discard()
    transport.deliver(message)
    #expect(recorder.all == externalChange("key"))
  }

  @Test func `A Message Says Nothing About What Was Written`() throws {
    let transport = TestTransport()
    let (_, theirs) = try makeSharedStores(externalChanges: .transport(transport))

    theirs.set("first", forKey: "one")
    try theirs.sync()
    let first = transport.discard()
    theirs.removeAll()
    try theirs.sync()
    let second = transport.discard()

    #expect(Set(first).count == 1)
    #expect(Set(first) == Set(second))
  }

  @Test func `A Burst Of Writes Sends Few Messages`() throws {
    let transport = TestTransport()
    let (_, theirs) = try makeSharedStores(externalChanges: .transport(transport))

    theirs.withExclusiveLock { store in
      for index in 0..<100 { store.set(index, forKey: "key") }
      #expect(transport.discard().isEmpty)
    }
    try theirs.sync()
    #expect(transport.discard().count == 1)
  }

  // MARK: - Lifecycle

  @Test func `A Store Receives Only While It Has A Listener And Is Not Suspended`() throws {
    let transport = TestTransport()
    let (ours, _) = try makeSharedStores(externalChanges: .transport(transport))
    #expect(transport.receiverCount == 0)

    let subscriptions = [ours.subscribe { _ in }, ours.subscribe { _ in }]
    #expect(transport.receiverCount == 1)
    subscriptions[0].cancel()
    #expect(transport.receiverCount == 1)

    ours.suspend()
    #expect(transport.receiverCount == 0)
    ours.resume()
    #expect(transport.receiverCount == 1)

    subscriptions[1].cancel()
    #expect(transport.receiverCount == 0)

    let last = ours.subscribe { _ in }
    defer { last.cancel() }
    #expect(transport.receiverCount == 1)
    ours.close()
    #expect(transport.receiverCount == 0)
  }

  @Test func `A Transport Can Deliver While It Sends`() throws {
    let transport = TestTransport(deliversAtOnce: true)
    let (ours, theirs) = try makeSharedStores(externalChanges: .transport(transport))
    let recorder = ChangeRecorder()
    let subscriptions = [ours.subscribe(recorder.record), theirs.subscribe { _ in }]
    defer { subscriptions.forEach { $0.cancel() } }

    theirs.withExclusiveLock { store in
      store.set(1, forKey: "one")
      store.set(2, forKey: "two")
    }
    #expect(recorder.batches == [externalChange("one", "two")])
  }

  @Test func `A Single Process Store Has No Use For A Transport`() throws {
    let transport = TestTransport()
    let store = try makeStore(externalChanges: .transport(transport))
    let subscription = store.subscribe { _ in }
    defer { subscription.cancel() }

    store.set(1, forKey: "key")
    #expect(transport.discard().isEmpty)
    #expect(transport.receiverCount == 0)
  }

  @Test func `Configurations Are Equal When They Share One Transport Value`() {
    let changes = MMKVConfiguration.ExternalChanges.transport(TestTransport())
    let copy = changes
    #expect(copy == changes)
    #expect(copy.hashValue == changes.hashValue)
    #expect(.transport(TestTransport()) != changes)
    #expect(changes != .notificationsOnly)
  }
}

/// Opens the files of one store twice, as two processes that know their directory by different
/// paths would.
private func makeSharedStores(
  externalChanges: MMKVConfiguration.ExternalChanges,
  secondExternalChanges: MMKVConfiguration.ExternalChanges? = nil,
  encryption: MMKVConfiguration.Encryption? = nil
) throws -> (first: MMKVStore, second: MMKVStore) {
  let directories = (temporaryRootDirectory(), temporaryRootDirectory())
  let first = try makeStore(
    id: "shared",
    rootDirectory: directories.0,
    mode: .multiProcess,
    encryption: encryption,
    externalChanges: externalChanges
  )
  // The files are created when the store is first used.
  _ = first.count
  for name in ["shared", "shared.crc"] {
    try FileManager.default.linkItem(
      atPath: "\(directories.0)/\(name)",
      toPath: "\(directories.1)/\(name)"
    )
  }
  let second = try makeStore(
    id: "shared",
    rootDirectory: directories.1,
    mode: .multiProcess,
    encryption: encryption,
    externalChanges: secondExternalChanges ?? externalChanges
  )
  return (first, second)
}

/// A transport that keeps what it is sent until the test says how to deliver it.
private final class TestTransport: MMKVChangeTransport {
  private let lock = NSLock()
  nonisolated(unsafe) private var waiting = [[UInt8]]()
  nonisolated(unsafe) private var receivers = [UUID: @Sendable ([UInt8]) -> Void]()
  private let deliversAtOnce: Bool

  init(deliversAtOnce: Bool = false) {
    self.deliversAtOnce = deliversAtOnce
  }

  var receiverCount: Int {
    self.lock.withLock { self.receivers.count }
  }

  func send(_ message: [UInt8]) {
    self.lock.withLock { self.waiting.append(message) }
    if self.deliversAtOnce { self.deliver() }
  }

  func receive(_ onMessage: @escaping @Sendable ([UInt8]) -> Void) -> MMKVSubscription {
    let id = UUID()
    self.lock.withLock { self.receivers[id] = onMessage }
    return MMKVSubscription {
      self.lock.withLock { _ = self.receivers.removeValue(forKey: id) }
    }
  }

  /// Loses the messages that wait, and returns them.
  @discardableResult
  func discard() -> [[UInt8]] {
    self.lock.withLock {
      defer { self.waiting = [] }
      return self.waiting
    }
  }

  func deliver(times: Int = 1) {
    for message in self.discard() {
      for _ in 0..<times { self.deliver(message) }
    }
  }

  func deliver(_ message: [UInt8]) {
    for receiver in self.lock.withLock({ Array(self.receivers.values) }) { receiver(message) }
  }

  /// Delivers the messages that wait in no order, each of them not at all, once or twice.
  func deliverBadly() {
    for message in self.discard().shuffled() {
      for _ in 0..<Int.random(in: 0...2) { self.deliver(message) }
    }
  }
}
