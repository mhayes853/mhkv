import Foundation
import SwiftMMKV

extension Round {
  func counters() throws {
    guard let worker = Int(role) else {
      let total = workers * parameter
      if role == "swift" {
        var seen = [Bool](repeating: false, count: total + 1)
        for id in 0..<workers {
          let tickets = try readLog([Int32].self, worker: id)
          try check(tickets.count == parameter, "worker \(id) did not finish all increments")
          for ticket in tickets {
            let index = Int(ticket)
            try check((1...total).contains(index), "worker \(id) got invalid ticket \(ticket)")
            try check(!seen[index], "worker \(id) got duplicate ticket \(ticket)")
            seen[index] = true
          }
        }
        print("  All \(total) increments produced distinct tickets in 1...\(total)")
      }
      return try verifyIntegers(root, reader: role, expected: ["counter": Int32(total)])
    }

    let store = try openWorker()
    defer { store.close() }
    var tickets = [Int32]()
    var random = generator(worker)
    for step in 0..<parameter {
      let updated = store.update(forKey: "counter", as: Int32.self) { current in
        let next = (current ?? 0) + 1
        // Occasionally hold the lock across a scheduling opportunity.
        if random.draw(32) == 0 { usleep(100) }
        current = next
        tickets.append(next)
      }
      try check(updated, "worker \(worker) failed increment \(step)")
    }
    try store.sync()
    try writeLog(tickets)
  }
}
