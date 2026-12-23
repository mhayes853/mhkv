import Foundation
import MMKVReference
import SwiftMMKV

let keysPerWriter = 20_000

func writeShared(_ root: URL, engine: String) throws {
  func write(prefix: String, set: (Int32, String) -> Bool) throws {
    try Data().write(to: root.appendingPathComponent("\(engine).ready"))
    try waitForFile(root.appendingPathComponent("go"), "timed out waiting for both writers")
    for index in 0..<keysPerWriter {
      let key = "\(prefix)-\(index)"
      try check(set(Int32(index), key), "\(engine) failed to write \(key)")
    }
  }

  switch engine {
  case "swift":
    let store = try openSwift(root, shared: true)
    defer { store.close() }
    try write(prefix: "b") { store.set($0, forKey: $1) }
    try store.sync()
  case "reference":
    let store = try ReferenceStore(id: "store", directory: root.path, isMultiProcess: true)
    defer { store.close() }
    try write(prefix: "a") { store.set($0, forKey: $1) }
    store.sync()
  default:
    throw Failure("unknown writer \(engine)")
  }
}
