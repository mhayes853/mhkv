import Foundation
import MHKV
import MMKVReference

// Unless recovering, the store has completed its writes. Reject a broken checkpoint even if a
// writable open would have recovered it. The parent gives C++ only a copy of the validated pair.
// Recovery instead expects an invalid pair, which it opens for writing and syncs.
func verifySnapshot<T: Equatable>(
  _ root: URL,
  reader: String,
  shared: Bool = true,
  recovering: Bool = false,
  expected: [String: T],
  swift: (MMKVStore, String) -> T?,
  reference: (ReferenceStore, String) -> T?
) throws {
  if !recovering { try validate(root, empty: expected.isEmpty) }
  func verify(_ keys: Set<String>, count: Int, read: (String) -> T?) throws {
    let wanted = Set(expected.keys)
    try check(
      keys == wanted,
      "\(reader) missing \(keysMissing(wanted, keys)), unexpected \(keysMissing(keys, wanted))"
    )
    try check(count == expected.count, "\(reader) counted \(count) of \(expected.count) keys")
    for (key, value) in expected {
      let actual = read(key)
      try check(
        actual == value,
        "\(reader) wrong value for \(key): \(String(describing: actual).prefix(80))"
      )
    }
  }
  func keysMissing(_ left: Set<String>, _ right: Set<String>) -> [String] {
    Array(left.subtracting(right).sorted().prefix(5))
  }
  switch reader {
  case "swift":
    let store = try openSwift(root, shared: shared, readOnly: !recovering)
    defer { store.close() }
    try verify(Set(store.keys), count: store.count) { swift(store, $0) }
    if recovering { try store.sync() }
  case "reference":
    var config = ReferenceStore.Configuration(id: "store", directory: root.path)
    config.isMultiProcess = shared
    config.isReadOnly = true
    let store = try ReferenceStore(config)
    defer { store.close() }
    try verify(Set(store.keys), count: store.count) { reference(store, $0) }
  default:
    throw Failure("unknown reader \(reader)")
  }
  print("  \(reader) verified \(expected.count) keys")
}

func verifyIntegers(
  _ root: URL,
  reader: String,
  shared: Bool = true,
  recovering: Bool = false,
  expected: [String: Int32]
) throws {
  try verifySnapshot(
    root,
    reader: reader,
    shared: shared,
    recovering: recovering,
    expected: expected,
    swift: { $0.value(forKey: $1, as: Int32.self) },
    reference: { $0.int32(forKey: $1) }
  )
}
