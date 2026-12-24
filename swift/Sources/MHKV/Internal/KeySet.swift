/// A set of store keys, told apart by their UTF-8 bytes as MMKV tells them apart.
///
/// Swift's `String` compares by canonical equivalence instead, so a `Set<String>` holds only one
/// of "\u{e9}" and "e\u{301}", which are two keys of a store.
struct KeySet: Sendable {
  private var keys = Set<Element>()

  init() {}

  init(_ keys: some Sequence<String>) {
    self.keys = Set(keys.lazy.map(Element.init))
  }

  func contains(_ key: String) -> Bool {
    self.keys.contains(Element(key: key))
  }

  /// Adds `key`, and says whether it was not here yet.
  mutating func insert(_ key: String) -> Bool {
    self.keys.insert(Element(key: key)).inserted
  }

  private struct Element: Hashable {
    let key: String

    static func == (lhs: Self, rhs: Self) -> Bool {
      lhs.key.hasSameBytes(as: rhs.key)
    }

    func hash(into hasher: inout Hasher) {
      self.key.hashBytes(into: &hasher)
    }
  }
}

extension String {
  /// Whether this and `other` are the same key to MMKV. `==` is true of keys that differ in their
  /// bytes and are canonically equivalent.
  func hasSameBytes(as other: String) -> Bool {
    guard self.utf8.count == other.utf8.count else { return false }
    return self.withFastBytes { bytes in
      other.withFastBytes { otherBytes in
        guard let base = bytes.baseAddress, let otherBase = otherBytes.baseAddress else {
          return true
        }
        return rawBytesEqual(base, otherBase, count: bytes.count)
      }
    }
  }

  /// Hashes what ``hasSameBytes(as:)`` compares.
  func hashBytes(into hasher: inout Hasher) {
    self.withFastBytes { hasher.combine(bytes: $0) }
    // A byte that no UTF-8 has ends the key, so that keys hashed in a row do not run together.
    hasher.combine(0xFF as UInt8)
  }

  /// Lends the key's UTF-8, which is only copied for a string bridged from Objective-C.
  @inline(__always)
  private func withFastBytes<R>(_ body: (UnsafeRawBufferPointer) -> R) -> R {
    self.utf8.withContiguousStorageIfAvailable { body(UnsafeRawBufferPointer($0)) }
      ?? withKeyBytes(self, body)
  }
}

extension [String] {
  /// Sorts keys by `<`, and those that it calls equal by their bytes, so that the keys of a store
  /// always end up in the same order.
  mutating func sortKeys() {
    self.sort()
    var start = 0
    for end in self.indices.dropFirst() + [self.count]
    where end == self.count || self[end] != self[start] {
      if end - start > 1 {
        self[start..<end].sort { $0.utf8.lexicographicallyPrecedes($1.utf8) }
      }
      start = end
    }
  }
}

extension Dictionary where Key == String {
  /// Adds `value` unless `key`, or a key canonically equivalent to it, has one already, so that
  /// each key of the dictionary is paired with the value of that very key in the store.
  mutating func insertFirst(_ value: Value, forKey key: String) {
    if let first = self.updateValue(value, forKey: key) {
      self[key] = first
    }
  }
}
