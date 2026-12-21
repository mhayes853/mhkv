import Foundation

@_spi(DurabilityTesting) import SwiftMMKV

let rowCount = 5_000

func rewrite(_ root: URL, work: URL) throws {
  let store = try openSwift(root, shared: true)
  for index in 0..<rowCount {
    let key = "row-\(index)"
    try check(store.set(Int32(index + 1), forKey: key), "write failed for \(key)")
  }
  try store.sync()
  for file in ["store", "store.crc"] {
    try FileManager.default.copyItem(
      at: root.appendingPathComponent(file),
      to: work.appendingPathComponent(file)
    )
  }

  // Don't return to the writer to publish the replacement checksum. The process alarm
  // still applies if the parent disappears.
  store.interruptAfterNextDataFlush {
    do {
      try Data().write(to: work.appendingPathComponent("flushed"))
    } catch {
      FileHandle.standardError.write(Data("Could not mark the data flush: \(error)\n".utf8))
      exit(1)
    }
    while true { pause() }
  }
  store.removeValues(forKeys: ["row-0", "row-1"])
  throw Failure("missed the data flush during removal")
}
