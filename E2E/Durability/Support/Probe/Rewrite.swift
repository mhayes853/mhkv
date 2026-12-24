import Foundation
@_spi(DurabilityTesting) import SwiftMMKV

let rowCount = 5_000

enum RewriteScenario: String {
  case rewrite
  case compact = "compact-on-write"
  case partial = "partial-rewrite"
  case interruptedRecovery = "interrupted-recovery"

  var shared: Bool { self != .compact }
}

func rewrite(_ root: URL, work: URL, generation: Int, scenario: RewriteScenario) throws {
  let store = try openSwift(root, shared: scenario.shared)
  if generation == 1 {
    for index in 0..<rowCount {
      let key = "row-\(index)"
      try check(store.set(Int32(index + 1), forKey: key), "write failed for \(key)")
    }
  } else {
    // A stale recovery could have the right key count and all the original values.
    let key = "row-\(rowCount - 1)"
    let previous = Int32(rowCount + generation - 2)
    try check(store.value(forKey: key, as: Int32.self) == previous, "missing previous checkpoint")
    try check(store.set(previous + 1, forKey: key), "failed to advance \(key)")
  }
  try store.sync()
  for file in ["store", "store.crc"] {
    try FileManager.default.copyItem(
      at: root.appendingPathComponent(file),
      to: work.appendingPathComponent(file)
    )
  }

  pauseAfterFlush(store, marker: work.appendingPathComponent("flushed"))
  if scenario == .compact {
    // Leave the logical contents unchanged. Each append takes at least one byte, so
    // the file size bounds the number of overwrites before we must run out of space.
    let key = "row-\(generation - 1)"
    for _ in 0...store.byteSize {
      try check(store.set(Int32(generation), forKey: key), "overwrite failed for \(key)")
    }
    throw Failure("missed the data flush during compaction")
  }
  store.removeValues(forKeys: ["row-0", "row-1"])
  throw Failure("missed the data flush during removal")
}

func interruptRecovery(_ root: URL, work: URL) throws {
  let store = try openSwift(root, shared: true)
  // Plain stores load lazily. Arm the hook before the first read starts recovery.
  pauseAfterFlush(store, marker: work.appendingPathComponent("restored"))
  _ = store.count
  throw Failure("missed the data flush during recovery")
}

private func pauseAfterFlush(_ store: MMKVStore, marker: URL) {
  // Keep the store locked until the parent kills us. The probe alarm bounds the wait.
  store.interruptAfterNextDataFlush {
    do {
      try Data().write(to: marker)
    } catch {
      FileHandle.standardError.write(Data("Could not mark the data flush: \(error)\n".utf8))
      exit(1)
    }
    while true { pause() }
  }
}
