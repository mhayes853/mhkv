import Foundation
import SwiftMMKV

/// The deadline for every marker another process creates.
func waitForFile(_ file: URL, _ message: @autoclosure () -> String) throws {
  let deadline = ContinuousClock.now + .seconds(30)
  while !FileManager.default.fileExists(atPath: file.path) {
    try check(ContinuousClock.now < deadline, message())
    usleep(1_000)
  }
}

// All processes in one round receive the same configuration and a distinct role.
struct Round {
  let root: URL
  let role: String
  let signals: URL
  let workers: Int
  let seed: UInt64
  let number: Int
  let parameter: Int

  init(_ root: URL, _ args: [String]) throws {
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
    try waitForFile(
      signals.appendingPathComponent(name),
      "\(role) timed out waiting for \(name)"
    )
  }

  func openWorker() throws -> MMKVStore {
    let store = try openSwift(root, shared: true)
    _ = store.count
    try signal("ready-\(role)")
    try wait(for: "go")
    return store
  }
}

// SplitMix64 gives each worker a reproducible stream independent of process scheduling.
struct Generator {
  var state: UInt64

  mutating func draw(_ bound: Int) -> Int {
    state &+= 0x9e37_79b9_7f4a_7c15
    var z = state
    z = (z ^ (z >> 30)) &* 0xbf58_476d_1ce4_e5b9
    z = (z ^ (z >> 27)) &* 0x94d0_49bb_1331_11eb
    z ^= z >> 31
    return Int(z % UInt64(bound))
  }
}

extension Round {
  func generator(_ worker: Int) -> Generator {
    Generator(state: seed ^ (UInt64(worker) << 32) ^ (UInt64(number) << 48))
  }

  func writeLog(_ values: some Encodable) throws {
    try JSONEncoder().encode(values).write(to: signals.appendingPathComponent("log-\(role)"))
  }

  func readLog<T: Decodable>(_ type: T.Type, worker: Int) throws -> T {
    let data = try Data(contentsOf: signals.appendingPathComponent("log-\(worker)"))
    return try JSONDecoder().decode(type, from: data)
  }
}
