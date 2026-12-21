import Foundation
import SwiftMMKV

private let accounts = (0..<100).map { "account-\($0)" }
private let initialBalance: Int32 = 1_000

func initializeAccounts(_ root: URL) throws {
  let store = try openSwift(root, shared: true)
  defer { store.close() }
  for key in accounts {
    try check(store.set(initialBalance, forKey: key), "failed to initialize \(key)")
  }
  try store.sync()
}

private struct Transfer: Codable {
  let from: String
  let to: String
  let amount: Int32
}

private func balance(_ store: MMKVStore, _ key: String) throws -> Int32 {
  guard let value = store.value(forKey: key, as: Int32.self), value >= 0 else {
    throw Failure("missing or negative balance for \(key)")
  }
  return value
}

extension Round {
  func transfers() throws {
    if role == "observer" { return try observeBalances() }
    guard let worker = Int(role) else {
      // Net deltas commute. Reconstruct the result without assuming a schedule or
      // serializing the workers on a second, shared log.
      var expected = Dictionary(uniqueKeysWithValues: accounts.map { ($0, initialBalance) })
      for id in 0..<workers {
        let log = try readLog([Transfer].self, worker: id)
        try check(log.count == parameter, "worker \(id) did not finish all transfers")
        for transfer in log {
          expected[transfer.from, default: 0] -= transfer.amount
          expected[transfer.to, default: 0] += transfer.amount
        }
      }
      try check(expected.values.allSatisfy { $0 >= 0 }, "overdrawn account in transfer history")
      return try verifyIntegers(root, reader: role, expected: expected)
    }

    let store = try openWorker()
    defer { store.close() }
    try wait(for: "watching")
    var random = generator(worker)
    var log = [Transfer]()
    for step in 0..<parameter {
      let source = random.draw(accounts.count)
      let target = (source + 1 + random.draw(accounts.count - 1)) % accounts.count
      let from = accounts[source]
      let to = accounts[target]
      let requested = Int32(random.draw(20) + 1)
      let amount = try store.withExclusiveLock { store in
        let available = try balance(store, from)
        let destination = try balance(store, to)
        let amount = min(requested, available)
        try check(store.set(available - amount, forKey: from), "debit failed at \(step)")
        try check(store.set(destination + amount, forKey: to), "credit failed at \(step)")
        return amount
      }
      log.append(Transfer(from: from, to: to, amount: amount))
      if step == 0 && worker == 0 {
        try signal("first-transfer")
        try wait(for: "observed")
      }
    }
    try store.sync()
    try writeLog(log)
    try signal("done-\(worker)")
  }

  private func observeBalances() throws {
    let store = try openSwift(root, shared: true)
    defer { store.close() }
    var snapshots = 0
    func inspect() throws {
      try store.withExclusiveLock { store in
        var total: Int64 = 0
        for key in accounts { total += Int64(try balance(store, key)) }
        try check(total == 100_000, "snapshot \(snapshots) contained \(total) units")
      }
      snapshots += 1
    }
    try inspect()
    try signal("watching")
    try wait(for: "first-transfer")
    try inspect()
    try signal("observed")
    while !(0..<workers)
      .allSatisfy({
        FileManager.default.fileExists(atPath: signals.appendingPathComponent("done-\($0)").path)
      })
    {
      usleep(1_000)
      try inspect()
    }
    try inspect()
    print("  Conserved 100,000 units across \(snapshots) locked snapshots")
  }
}
