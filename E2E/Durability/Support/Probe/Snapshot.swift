import Foundation
import MMKVReference
import SwiftMMKV

// These stores have completed their writes. Reject a broken checkpoint even if a writable
// open would have recovered it. The parent gives C++ only a copy of the validated pair.
func verifySnapshot<T: Equatable>(
  _ root: URL,
  reader: String,
  expected: [String: T],
  swift: (MMKVStore, String) -> T?,
  reference: (ReferenceStore, String) -> T?
) throws {
  try validate(root, empty: expected.isEmpty)
  func verify(_ keys: Set<String>, read: (String) -> T?) throws {
    let wanted = Set(expected.keys)
    try check(
      keys == wanted,
      "\(reader) missing \(keysMissing(wanted, keys)), unexpected \(keysMissing(keys, wanted))"
    )
    for (key, value) in expected {
      try check(read(key) == value, "\(reader) wrong value for \(key)")
    }
  }
  func keysMissing(_ left: Set<String>, _ right: Set<String>) -> [String] {
    Array(left.subtracting(right).sorted().prefix(5))
  }
  switch reader {
  case "swift":
    let store = try openSwift(root, shared: true, readOnly: true)
    defer { store.close() }
    try verify(store.keys) { swift(store, $0) }
  case "reference":
    var config = ReferenceStore.Configuration(id: "store", directory: root.path)
    config.isMultiProcess = true
    config.isReadOnly = true
    let store = try ReferenceStore(config)
    defer { store.close() }
    try verify(store.keys) { reference(store, $0) }
  default:
    throw Failure("unknown reader \(reader)")
  }
  print("  \(reader) verified \(expected.count) keys")
}

func verifyIntegers(_ root: URL, reader: String, expected: [String: Int32]) throws {
  try verifySnapshot(
    root,
    reader: reader,
    expected: expected,
    swift: { $0.value(forKey: $1, as: Int32.self) },
    reference: { $0.int32(forKey: $1) }
  )
}
