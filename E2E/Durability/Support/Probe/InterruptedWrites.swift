import Foundation
import SwiftMMKV

func overwrite(_ source: URL, _ interrupted: URL) throws {
  let store = try openSwift(source)
  defer { store.close() }
  try check(store.set(Int32(1), forKey: "first"), "initial write failed")
  try store.sync()
  let before = try Data(contentsOf: source.appendingPathComponent("store"))
  try FileManager.default.copyItem(
    at: source.appendingPathComponent("store.crc"),
    to: interrupted.appendingPathComponent("store.crc")
  )
  try check(store.set(Int32(3), forKey: "first"), "overwrite failed")
  try check(store.value(forKey: "first", as: Int32.self) == 3, "overwrite was not visible")
  let after = try Data(contentsOf: source.appendingPathComponent("store"))
  try check(before != after, "overwrite left the data unchanged")
  try after.write(to: interrupted.appendingPathComponent("store"))
}

func lostAppend(_ source: URL, _ interrupted: URL, releaseBeforeSync: Bool) throws {
  let store = try openSwift(source)
  defer { store.close() }
  try check(store.set(Int32(1), forKey: "first"), "first write failed")
  try check(store.set(Int32(2), forKey: "second"), "second write failed")
  if releaseBeforeSync { store.releaseMemory() }
  try loseNextAppend(store, source: source, interrupted: interrupted)
}

func staleJournal(_ source: URL, _ interrupted: URL) throws {
  let store = try openSwift(source)
  defer { store.close() }
  try check(store.set(Int32(0), forKey: "first"), "initial value failed")
  try check(store.set(Int32(2), forKey: "second"), "second write failed")
  let removed = ["removed-a", "removed-b"]
  for key in removed { try check(store.set(Int32(9), forKey: key), "write failed for \(key)") }
  try store.sync()
  let before = try Data(contentsOf: source.appendingPathComponent("store"))

  // A batch removal leaves a complete but retired journal. Replaying it would
  // resurrect both keys and undo the subsequent checkpointed overwrite.
  store.removeValues(forKeys: removed)
  try check(store.count == 2, "batch removal failed")
  try check(store.set(Int32(1), forKey: "first"), "overwrite failed")
  try loseNextAppend(store, source: source, interrupted: interrupted)
  try FileManager.default.copyItem(
    at: source.appendingPathComponent("store.journal"),
    to: interrupted.appendingPathComponent("store.journal")
  )
  try checkRetiredJournal(interrupted, before: before)
}

private func loseNextAppend(_ store: MMKVStore, source: URL, interrupted: URL) throws {
  try store.sync()
  let data = try Data(contentsOf: source.appendingPathComponent("store"))
  try data.write(to: interrupted.appendingPathComponent("store"))

  try check(store.set(Int32(3), forKey: "third"), "append failed")
  let later = try Data(contentsOf: source.appendingPathComponent("store.crc"))
  try checkMismatch(data, against: metadata(later))
  try later.write(to: interrupted.appendingPathComponent("store.crc"))
}
