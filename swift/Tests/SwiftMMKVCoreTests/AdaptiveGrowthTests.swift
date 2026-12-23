import Foundation
import Testing

@testable import SwiftMMKV

@Suite struct AdaptiveGrowthTests {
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
}
