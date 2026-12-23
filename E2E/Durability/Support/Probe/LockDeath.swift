import Foundation
import SwiftMMKV

extension Round {
  func lockDeath() throws {
    let victim = parameter
    guard let worker = Int(role) else {
      let expected = Dictionary(
        uniqueKeysWithValues: (1...number)
          .map {
            ("round-\($0)", Int32(workers - 1))
          }
      )
      return try verifyIntegers(root, reader: role, expected: expected)
    }

    let store = try openWorker()
    defer { store.close() }
    if worker == victim {
      try store.withExclusiveLock { _ in
        try signal("held")
        while true { pause() }
      }
    }

    // Prove actual contention on the metadata inode. A sleep cannot tell us whether the
    // victim ever acquired its lock. The parent waits for every failed attempt before killing.
    try wait(for: "held")
    let fd = open(root.appendingPathComponent("store.crc").path, O_RDWR)
    try check(fd >= 0, "cannot open lock file")
    defer { close(fd) }
    let blocked = flock(fd, LOCK_EX | LOCK_NB) == -1 && errno == EWOULDBLOCK
    try check(blocked, "worker \(worker) was not excluded by the lock holder")
    try signal("blocked-\(worker)")
    let updated = store.update(forKey: "round-\(number)", as: Int32.self) { value in
      value = (value ?? 0) + 1
    }
    try check(updated, "worker \(worker) failed to update after lock release")
    try store.sync()
  }
}
