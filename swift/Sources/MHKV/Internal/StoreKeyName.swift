/// A store key that is compared by its UTF-8 bytes, as MMKV compares keys.
///
/// Swift's `String` compares by canonical equivalence instead, so a `Set<String>` holds only one
/// of "\u{e9}" and "e\u{301}", which are two keys of a store.
struct StoreKeyName: Hashable, Sendable {
  let name: String

  init(_ name: String) {
    self.name = name
  }

  // The hash is the string's own, which is the same for all names that are equal here.
  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.name.hasSameBytes(as: rhs.name)
  }
}

extension String {
  /// Whether this and `other` are the same key to MMKV.
  func hasSameBytes(as other: String) -> Bool {
    withKeyBytes(self) { bytes in
      withKeyBytes(other) { otherBytes in
        bytes.count == otherBytes.count && bytes.elementsEqual(otherBytes)
      }
    }
  }
}
