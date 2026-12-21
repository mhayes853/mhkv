import Foundation
import SwiftMMKV

// All processes in one round receive the same configuration and a distinct role.
struct Round {
  let root: URL
  let role: String
  let signals: URL
  let workers: Int
  let seed: UInt64
  let number: Int
  let parameter: Int

  init(_ root: URL, _ arguments: ArraySlice<String>) throws {
    let args = Array(arguments)
    guard args.count == 6, let workers = Int(args[2]), workers >= 2,
      let seed = UInt64(args[3]), let number = Int(args[4]), let parameter = Int(args[5])
    else { throw Failure("expected role, signals, workers, seed, round and parameter") }
    self.root = root
    self.role = args[0]
    self.signals = URL(fileURLWithPath: args[1], isDirectory: true)
    self.workers = workers
    self.seed = seed
    self.number = number
    self.parameter = parameter
  }

  func signal(_ name: String) throws {
    try Data().write(to: signals.appendingPathComponent(name))
  }

  func wait(for name: String) throws {
    let path = signals.appendingPathComponent(name).path
    let deadline = ContinuousClock.now + .seconds(30)
    while !FileManager.default.fileExists(atPath: path) {
      try check(ContinuousClock.now < deadline, "\(role) timed out waiting for \(name)")
      usleep(1_000)
    }
  }

  func openWorker() throws -> MMKVStore {
    let store = try openSwift(root, shared: true)
    _ = store.count
    try signal("ready-\(role)")
    try wait(for: "go")
    return store
  }
}
