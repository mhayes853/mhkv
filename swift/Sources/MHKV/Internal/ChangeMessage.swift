/// The messages that an ``MMKVChangeTransport`` carries, each of which says that one store changed.
///
/// A message is a byte with the version of its format, and the MD5 digest of the store's identifier.
/// The directory is left out, because processes can know the same files by different paths. Stores of
/// one name in two directories then hear of each other's changes, which costs each a check.
struct ChangeMessage: Sendable {
  private static let version: UInt8 = 1

  let bytes: [UInt8]

  init(storeID: String) {
    self.bytes = [Self.version] + StorePaths.md5(storeID)
  }

  /// Whether the store of this message may be the one that `message` says changed. A message in
  /// another format, which another version of the package may send, may be for any store.
  func mayDescribeSameStore(as message: [UInt8]) -> Bool {
    let isKnownFormat = message.count == self.bytes.count && message[0] == Self.version
    return !isKnownFormat || message == self.bytes
  }
}
