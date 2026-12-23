import Foundation
import SwiftMMKV

private enum Operation {
  case put([UInt8])
  case remove, read, release, sync, trim, reopen
}

extension Round {
  // Only one worker mutates each key. File growth, compaction and remapping are shared.
  // Generate the stream again in each verifier, without consulting writer output.
  private func operations(for worker: Int, perform: (Int, String, Operation) throws -> Void)
    rethrows
  {
    var random = generator(worker)
    let steps = number == 1 ? parameter / 2 : parameter - parameter / 2
    for step in 0..<steps {
      let key = "worker-\(worker)-\(random.draw(32))"
      let operation: Operation
      switch random.draw(100) {
      case 0..<40:
        let text = random.draw(8) == 0 ? "" : "🍏 \(number)/\(worker)/\(step)"
        operation = .put(Array(text.utf8))
      case 40..<55: operation = .remove
      case 55..<70: operation = .read
      case 70..<78: operation = .release
      case 78..<85: operation = .sync
      case 85..<90: operation = .trim
      case 90..<95: operation = .reopen
      default:
        let size = 32_768 + random.draw(32_768)
        operation = .put([UInt8](repeating: UInt8(random.draw(256)), count: size))
      }
      try perform(step, key, operation)
    }
  }

  private func expectedValues() -> [String: [UInt8]] {
    var expected = [String: [UInt8]]()
    for worker in 0..<workers {
      expected["phase-\(number)-\(worker)"] = [UInt8(number)]
      operations(for: worker) { _, key, operation in
        switch operation {
        case .put(let value): expected[key] = value
        case .remove: expected[key] = nil
        default: break
        }
      }
    }
    return expected
  }

  private func clearBetweenPhases(_ store: MMKVStore, worker: Int) throws {
    if worker == 0 {
      try check(store.count > 0, "missing first phase before clear")
      store.removeAll()
      try store.sync()
      try signal("cleared")
    }
    try wait(for: "cleared")
    try check(store.keys.isEmpty, "worker \(worker) retained keys after another process cleared")
    try signal("empty-\(worker)")
    for id in 0..<workers { try wait(for: "empty-\(id)") }
  }

  func persistence() throws {
    guard let worker = Int(role) else {
      return try verifySnapshot(
        root,
        reader: role,
        expected: expectedValues(),
        swift: { $0.value(forKey: $1, as: [UInt8].self) },
        reference: { $0.bytes(forKey: $1) }
      )
    }

    var store = try openWorker()
    defer { store.close() }
    if number == 2 { try clearBetweenPhases(store, worker: worker) }
    let marker = "phase-\(number)-\(worker)"
    try check(store.set([UInt8(number)], forKey: marker), "failed to set \(marker)")
    var model = [String: [UInt8]]()
    try operations(for: worker) { step, key, operation in
      switch operation {
      case .put(let value):
        try check(store.set(value, forKey: key), "write failed at step \(step) for \(key)")
        model[key] = value
      case .remove:
        if model.removeValue(forKey: key) != nil {
          try check(store.removeValue(forKey: key), "removal failed at step \(step) for \(key)")
        }
        try check(!store.contains(key), "unexpected key \(key) after removal at step \(step)")
      case .read:
        try check(
          store.value(forKey: key, as: [UInt8].self) == model[key],
          "wrong value at step \(step) for \(key)"
        )
      case .release: store.releaseMemory()
      case .sync: try store.sync()
      case .trim: store.trim()
      case .reopen:
        store.close()
        store = try openSwift(root, shared: true)
      }
    }
    try store.sync()
  }
}
