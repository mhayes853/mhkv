import Foundation
import SwiftMMKV

private enum Mutation: String {
  case sync

  func expected(after generation: Int) -> [String: Int32] {
    var values = [String: Int32]()
    for index in 0..<generation {
      values["entry-\(index)"] = Int32(index)
    }
    return values
  }

  func apply(to store: MMKVStore, generation: Int) throws {
    let key = "entry-\(generation - 1)"
    try check(store.set(Int32(generation - 1), forKey: key), "write failed for \(key)")
  }
}

func checkpoint(_ root: URL, _ arguments: [String]) throws {
  guard arguments.count == 3, let mutation = Mutation(rawValue: arguments[1]),
    let generation = Int(arguments[2]), generation > 0
  else {
    throw Failure("expected a role, checkpoint operation and generation")
  }
  let role = arguments[0]
  if role != "writer" {
    return try verifyIntegers(root, reader: role, expected: mutation.expected(after: generation))
  }

  let store = try openSwift(root, shared: true)
  try mutation.apply(to: store, generation: generation)
  try store.sync()
  // Keep the mapping alive. No close or orderly exit may publish anything after this sync.
  try withExtendedLifetime(store) {
    try Data().write(to: root.appendingPathComponent("synced-\(generation)"))
    while true { pause() }
  }
}
