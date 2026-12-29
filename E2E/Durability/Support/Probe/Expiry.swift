import Foundation
import MHKV

private enum Action: String {
  case list, disable
}

private let permanent = ["kept-a": Int32(1), "kept-b": Int32(2)]

/// Lets a value expire in a store that has not been written to since its file was last rewritten,
/// then lists the keys or turns expiry off.
func expiry(_ root: URL, _ arguments: [String]) throws {
  guard arguments.count == 2, let action = Action(rawValue: arguments[1]) else {
    throw Failure("expected a role and what to do once the value has expired")
  }
  let role = arguments[0]
  if role != "writer" {
    return try verifyIntegers(root, reader: role, expected: permanent)
  }

  let store = try openSwift(root, shared: true)
  defer { store.close() }
  for (key, value) in permanent {
    try check(store.set(value, forKey: key), "write failed for \(key)")
  }
  try expireAfterRewrite("late", in: store)

  switch action {
  case .list:
    try check(store.count == permanent.count, "counted an expired key")
    try check(Set(store.keys) == Set(permanent.keys), "listed an expired key: \(store.keys)")
  case .disable:
    try store.disableExpiry()
    try check(!store.isExpiryEnabled, "expiry is still on")
    try check(
      store.value(forKey: "late", as: Int32.self) == nil,
      "turning expiry off brought an expired value back"
    )
  }
  try store.sync()
}

/// Returns once `key` has expired. Listing the keys drops one that expires sooner, which rewrites
/// the file while `key` is still in it.
private func expireAfterRewrite(_ key: String, in store: MMKVStore) throws {
  var wasRewrittenInTime = false
  while !wasRewrittenInTime {
    let deadline = Int64(time(nil)) + 4
    try check(
      store.set(Int32(3), forKey: "early", expiry: .after(.seconds(1))),
      "write failed for early"
    )
    try check(
      store.set(Int32(4), forKey: key, expiry: .at(secondsSince1970: deadline)),
      "write failed for \(key)"
    )
    var keys = store.keys
    while keys.contains("early") {
      usleep(50_000)
      keys = store.keys
    }
    // A stalled machine can miss the window, and then has to start over.
    wasRewrittenInTime = keys.contains(key)
    while Int64(time(nil)) <= deadline { usleep(50_000) }
  }
}
