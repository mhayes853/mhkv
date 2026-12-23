import Foundation
import Testing

@testable import SwiftMMKV

@Suite struct AdaptiveGrowthTests {
  // Fifteen records fit in a page. Write 16 triggers the first rewrite,
  // leaving the previous and current records. Write 30 triggers the second.
  private func overwrite(_ store: StoreInstance, byte: UInt8 = 65, expiry: UInt32 = 0) -> Bool {
    [UInt8](repeating: byte, count: pageSize / 16)
      .withUnsafeBytes {
        store.set(.bytes($0), forKey: "key", expiresInSeconds: expiry)
      }
  }

  private func fill(_ store: StoreInstance, count: Int, expiry: UInt32 = 0) {
    for _ in 0..<count {
      #expect(overwrite(store, expiry: expiry))
    }
  }

  // Keep an existing window open even on a slow test machine.
  private func extendWindow(_ store: StoreInstance) throws {
    try store.state.withLock { state in
      try #require(state.adaptiveGrowthDeadline != nil)
      state.adaptiveGrowthDeadline = .distantFuture
    }
  }

  @Test func `The First Open Selects Growth Independently Of Compaction`() throws {
    var configuration = MMKVConfiguration.temporary()
    #expect(configuration.growth == .default)
    let first = try StoreRegistry.open(configuration)
    configuration.growth = .adaptive(upTo: 3 * pageSize - 1)
    configuration.compaction = .opportunistic
    let second = try StoreRegistry.open(configuration)
    #expect(first === second)
    #expect(first.state.withLock { $0.adaptiveGrowthLimit == 0 })
    _ = first.close()

    let reopened = try StoreRegistry.open(configuration)
    #expect(reopened.totalSize == pageSize)
    #expect(reopened.state.withLock { $0.adaptiveGrowthLimit == 2 * pageSize })
    #expect(reopened.compactionIdleNanos != nil)
    _ = reopened.close()

    configuration.isReadOnly = true
    let reader = try StoreRegistry.open(configuration)
    defer { _ = reader.close() }
    #expect(reader.state.withLock { $0.adaptiveGrowthLimit == 0 })
  }

  @Test func `Each Pair Of Rewrites Grows At Most Twofold And Respects Whole Pages`() throws {
    var configuration = MMKVConfiguration.temporary()
    configuration.growth = .adaptive(upTo: 4 * pageSize - 1)
    let store = try StoreRegistry.open(configuration)
    fill(store, count: 16)
    #expect(store.totalSize == pageSize)
    try extendWindow(store)
    fill(store, count: 14)
    #expect(store.totalSize == 2 * pageSize)
    #expect(store.state.withLock { $0.adaptiveGrowthDeadline == nil })
    // With two pages the record headers can displace one record on smaller pages.
    fill(store, count: 30)
    #expect(store.totalSize == 2 * pageSize)
    try extendWindow(store)
    fill(store, count: 130)
    #expect(store.totalSize == 3 * pageSize)
    #expect(overwrite(store, byte: 66))
    #expect(store.sync() == true)
    _ = store.close()

    configuration.growth = .default
    let reopened = try StoreRegistry.open(configuration)
    defer { _ = reopened.close() }
    let expected = String(repeating: "B", count: pageSize / 16)
    #expect(reopened.string(forKey: "key") == expected)
    #expect(reopened.totalSize == 3 * pageSize)
    reopened.trim()
    #expect(reopened.totalSize == pageSize)
    #expect(reopened.string(forKey: "key") == expected)
  }

  @Test func `An Expired Window Starts A New Pair`() throws {
    var configuration = MMKVConfiguration.temporary()
    configuration.growth = .adaptive(upTo: 2 * pageSize)
    let store = try StoreRegistry.open(configuration)
    defer { _ = store.close() }
    fill(store, count: 16)
    try extendWindow(store)
    store.state.withLock { $0.adaptiveGrowthDeadline = MonotonicInstant(nanoseconds: 0) }
    fill(store, count: 14)
    #expect(store.totalSize == pageSize)
    try extendWindow(store)
    store.clearMemoryCache()
    #expect(store.state.withLock { $0.adaptiveGrowthDeadline == nil })
  }

  @Test func `Idle Compaction Breaks The Pair Without Growing`() throws {
    var configuration = MMKVConfiguration.temporary()
    configuration.growth = .adaptive(upTo: 2 * pageSize)
    configuration.compaction = .opportunistic(after: .seconds(600))
    let store = try StoreRegistry.open(configuration)
    defer { _ = store.close() }
    fill(store, count: 28)
    try extendWindow(store)
    store.state.withLock { $0.pendingCompaction?.earliest = MonotonicInstant(nanoseconds: 0) }
    store.compactIfIdle()
    #expect(store.state.withLock { $0.adaptiveGrowthDeadline == nil })
    #expect(store.totalSize == pageSize)
  }

  @Test(arguments: [
    MMKVConfiguration.Growth.default, .adaptive(upTo: -1), .adaptive(upTo: pageSize - 1)
  ])
  func `Default And Insufficient Budgets Preserve The Original Size`(
    growth: MMKVConfiguration.Growth
  ) throws {
    var configuration = MMKVConfiguration.temporary()
    configuration.growth = growth
    let store = try StoreRegistry.open(configuration)
    defer { _ = store.close() }
    fill(store, count: 30)
    #expect(store.totalSize == pageSize)
    #expect(store.state.withLock { $0.adaptiveGrowthDeadline == nil })
  }

  @Test(arguments: ["shared", "encrypted", "expiring"])
  func `Only Plain Single Process Stores Without Expiry Grow Proactively`(mode: String) {
    let root = temporaryDirectory()
    let configuration = StoreConfiguration(
      id: "store",
      rootDirectory: root,
      isMultiProcess: mode == "shared",
      growth: .adaptive(upTo: 2 * pageSize),
      encryptionKey: mode == "encrypted" ? [1, 2, 3] : nil
    )
    let store = StoreInstance(configuration, root: root)
    defer { _ = store.close() }
    fill(store, count: 30, expiry: mode == "expiring" ? 3600 : 0)
    #expect(store.totalSize == pageSize)
    #expect(store.state.withLock { $0.adaptiveGrowthDeadline == nil })
  }

  @Test func `Initial Capacity And Ordinary Growth May Exceed The Ceiling`() throws {
    var configuration = MMKVConfiguration.temporary()
    configuration.expectedCapacity = 3 * pageSize
    configuration.growth = .adaptive(upTo: 2 * pageSize)
    let store = try StoreRegistry.open(configuration)
    defer { _ = store.close() }
    #expect(store.totalSize == 3 * pageSize)
    let bytes = [UInt8](repeating: 65, count: 4 * pageSize)
    let written = bytes.withUnsafeBytes {
      store.set(.bytes($0), forKey: "big", expiresInSeconds: 0)
    }
    #expect(written)
    #expect(store.totalSize > bytes.count)
    store.clearMemoryCache()
    #expect(store.string(forKey: "big")?.utf8.count == bytes.count)
  }
}
