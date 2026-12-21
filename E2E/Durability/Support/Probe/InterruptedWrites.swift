import Foundation

@testable import SwiftMMKV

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
  try store.sync()
  let data = try Data(contentsOf: source.appendingPathComponent("store"))
  try data.write(to: interrupted.appendingPathComponent("store"))

  try check(store.set(Int32(3), forKey: "third"), "append failed")
  let later = try Data(contentsOf: source.appendingPathComponent("store.crc"))
  let meta = try metadata(later)
  let crc = try checksum(data, size: meta.actualSize)
  try check(crc != meta.crcDigest, "later metadata still matches the checkpoint data")
  try later.write(to: interrupted.appendingPathComponent("store.crc"))
}
