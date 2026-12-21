import Foundation
import SwiftMMKV

private enum Mutation: String {
  case sync, clear, remove, overwrite

  func expected(after generation: Int) -> [String: Int32] {
    if self == .clear { return [:] }
    var values = [String: Int32]()
    for index in 0..<generation {
      values["entry-\(index)"] = Int32(index)
    }
    if self == .overwrite { values["latest"] = Int32(generation) }
    return values
  }

  func apply(to store: MMKVStore, generation: Int) throws {
    let key = "entry-\(generation - 1)"
    try check(store.set(Int32(generation - 1), forKey: key), "write failed for \(key)")
    switch self {
    case .sync: break
    case .clear:
      let bytes = [UInt8](repeating: 42, count: 128 * 1024)
      try check(store.set(bytes, forKey: "large"), "failed to populate before clear")
      try store.sync()
      try check(store.count == 2, "expected two keys before clear")
      store.removeAll()
    case .remove:
      let removed = "removed-\(generation)"
      try check(store.set(Int32(generation), forKey: removed), "failed to seed \(removed)")
      try store.sync()
      try check(store.contains(removed) && store.removeValue(forKey: removed), "removal failed")
    case .overwrite:
      if generation == 1 {
        try check(store.set(Int32(0), forKey: "latest"), "failed to seed the old value")
      }
      try store.sync()
      try check(
        store.value(forKey: "latest", as: Int32.self) == Int32(generation - 1),
        "missing previous generation"
      )
      try check(store.set(Int32(generation), forKey: "latest"), "overwrite failed")
    }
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
