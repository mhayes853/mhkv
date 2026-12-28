/// Sixteen inline bytes for an AES IV, stored without a heap allocation.
struct InlineBytes16: Equatable, Sendable {
  var storage: (UInt64, UInt64) = (0, 0)

  init() {}

  init(storage: (UInt64, UInt64)) {
    self.storage = storage
  }

  init(reading memory: UnsafeRawPointer) {
    withUnsafeMutableBytes(of: &self.storage) {
      $0.copyMemory(from: UnsafeRawBufferPointer(start: memory, count: 16))
    }
  }

  init(_ bytes: [UInt8]) {
    let count = min(bytes.count, 16)
    if count > 0 {
      bytes.withUnsafeBytes { source in
        withUnsafeMutableBytes(of: &self.storage) { dest in
          dest.copyMemory(from: UnsafeRawBufferPointer(start: source.baseAddress!, count: count))
        }
      }
    }
  }

  var bytes: [UInt8] {
    withUnsafeBytes(of: self.storage) { Array($0) }
  }

  func write(to memory: UnsafeMutableRawPointer) {
    withUnsafeBytes(of: self.storage) {
      memory.copyMemory(from: $0.baseAddress!, byteCount: 16)
    }
  }

  static func == (lhs: InlineBytes16, rhs: InlineBytes16) -> Bool {
    lhs.storage == rhs.storage
  }
}

/// Sixty-four inline bytes for `MetaInfo`'s sixteen reserved 32-bit words, stored without a heap
/// allocation.
struct InlineReserved64: Equatable, Sendable {
  var storage: (UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64, UInt64) = (
    0, 0, 0, 0, 0, 0, 0, 0
  )

  init() {}

  init(reading memory: UnsafeRawPointer) {
    withUnsafeMutableBytes(of: &self.storage) {
      $0.copyMemory(from: UnsafeRawBufferPointer(start: memory, count: 64))
    }
  }

  func write(to memory: UnsafeMutableRawPointer) {
    withUnsafeBytes(of: self.storage) {
      memory.copyMemory(from: $0.baseAddress!, byteCount: 64)
    }
  }

  static func == (lhs: InlineReserved64, rhs: InlineReserved64) -> Bool {
    lhs.storage.0 == rhs.storage.0 && lhs.storage.1 == rhs.storage.1
      && lhs.storage.2 == rhs.storage.2 && lhs.storage.3 == rhs.storage.3
      && lhs.storage.4 == rhs.storage.4 && lhs.storage.5 == rhs.storage.5
      && lhs.storage.6 == rhs.storage.6 && lhs.storage.7 == rhs.storage.7
  }
}

/// The contents of a store's `.crc` file, MMKV's `MMKVMetaInfo`, which the C++ core copies to and
/// from the file with `memcpy`. The layout is therefore the C struct's on a little-endian 64-bit
/// platform: 112 bytes, with the flags aligned to offset 104.
struct MetaInfo: Equatable, Sendable {
  /// The versions of the layout. Each adds to what the file records.
  enum Version {
    /// Records how many full write-backs there have been.
    static let sequence: UInt32 = 1
    /// Records a random IV for encryption.
    static let randomIV: UInt32 = 2
    /// Records the data's size here as well as with its checksum.
    static let actualSize: UInt32 = 3
    /// Records flags.
    static let flag: UInt32 = 4
    /// Every version from this one on means the file is in a suspicious state.
    static let holder: UInt32 = 7
  }

  enum Flag {
    /// The store has expiring keys, so every value ends with an expiry time.
    static let enableKeyExpire: UInt64 = 1 << 0
  }

  static let size = 112

  var crcDigest: UInt32 = 0
  var version: UInt32 = Version.sequence
  /// How many full write-backs there have been.
  var sequence: UInt32 = 0
  /// The IV of an encrypted store, kept inline.
  var rawVector = InlineBytes16()
  var actualSize: UInt32 = 0
  /// The size and checksum as of the last full write-back, which a damaged file falls back to.
  var lastActualSize: UInt32 = 0
  var lastCRCDigest: UInt32 = 0
  /// Sixteen reserved words that MMKV never sets but copies back unchanged, kept inline. The last
  /// four hold the ``keyCheck``.
  var rawReserved = InlineReserved64()
  var flags: UInt64 = 0

  init() {}

  /// Reads the struct from the start of `memory`, which must hold at least ``size`` bytes.
  init(reading memory: UnsafeRawPointer) {
    func word(_ offset: Int) -> UInt32 { loadWord(memory, offset) }
    self.crcDigest = word(0)
    self.version = word(4)
    self.sequence = word(8)
    self.rawVector = InlineBytes16(reading: memory + 12)
    self.actualSize = word(28)
    self.lastActualSize = word(32)
    self.lastCRCDigest = word(36)
    self.rawReserved = InlineReserved64(reading: memory + 40)
    self.flags = UInt64(littleEndian: memory.loadUnaligned(fromByteOffset: 104, as: UInt64.self))
  }

  // MARK: - Checking the key

  /// Marks the reserved words as holding a key check, so that nothing else is taken for one.
  private static let keyCheckMark: UInt32 = 0x314B_4353  // "SCK1"

  /// Where the key check's header, its mark and sequence number, is in the struct.
  private static let keyCheckHeaderOffset = 88

  /// Tells whether a key is the one the data is encrypted with, or is `nil` when that is not known.
  ///
  /// It is recorded with the sequence number, and means nothing under another. The data gets
  /// another key, or loses its key, only in a rewrite, and every core starts a new sequence for
  /// one. The C++ core copies the reserved words back as they were, so after it rewrites a store
  /// the check no longer counts, where it could otherwise refuse the right key.
  private(set) var keyCheck: UInt64? {
    get {
      guard self.rawReserved.storage.6 == self.keyCheckHeader else { return nil }
      return self.rawReserved.storage.7
    }
    set {
      self.rawReserved.storage.6 = newValue == nil ? 0 : self.keyCheckHeader
      self.rawReserved.storage.7 = newValue ?? 0
    }
  }

  private var keyCheckHeader: UInt64 {
    UInt64(Self.keyCheckMark) | UInt64(self.sequence) << 32
  }

  /// Records the check of the cryptor the data was just rewritten with, or none for plain text.
  mutating func recordKeyCheck(of crypter: AESCryptor?) {
    self.keyCheck = crypter?.keyCheck(iv: self.rawVector)
  }

  /// Changes the sequence number without the data's key changing, so that a key check that counts
  /// goes on counting.
  mutating func moveToSequence(_ sequence: UInt32) {
    let keyCheck = self.keyCheck
    self.sequence = sequence
    self.keyCheck = keyCheck
  }

  /// Whether the metadata shows that data it describes is not encrypted with `crypter`'s key, or
  /// is encrypted when `crypter` is `nil`. When it does not, the key can still be wrong.
  func rulesOut(_ crypter: AESCryptor?) -> Bool {
    if let keyCheck {
      return crypter?.keyCheck(iv: self.rawVector) != keyCheck
    }
    // Encrypting data records a random IV, so data without one is plain text.
    return crypter != nil && self.version >= Version.randomIV && self.rawVector == InlineBytes16()
  }

  /// The fields that tell whether another process changed the data, read without the rest, so
  /// that checking for changes allocates nothing.
  struct Summary {
    var crcDigest: UInt32
    var sequence: UInt32
    var actualSize: UInt32

    init(reading memory: UnsafeRawPointer) {
      self.crcDigest = loadWord(memory, 0)
      self.sequence = loadWord(memory, 8)
      self.actualSize = loadWord(memory, 28)
    }

    /// Whether `metaInfo`, as an instance last loaded it, still describes the file: no process
    /// has written to it since.
    func describes(_ metaInfo: MetaInfo) -> Bool {
      self.sequence == metaInfo.sequence && self.crcDigest == metaInfo.crcDigest
        && self.actualSize == metaInfo.actualSize
    }
  }

  func hasFlag(_ flag: UInt64) -> Bool {
    self.flags & flag != 0
  }

  /// Writes the whole struct, as `MMKVMetaInfo::write` does, but in an order that suits a process
  /// stopping part way: the size and checksum after everything they depend on, such as the IV
  /// and the flags, and then the sequence number. The key check's header follows even that: a
  /// header ahead of the sequence number would count once the C++ core rewrote the store and
  /// reached that number.
  func write(to memory: UnsafeMutableRawPointer) {
    func store(_ value: UInt32, _ offset: Int) {
      memory.storeBytes(of: value.littleEndian, toByteOffset: offset, as: UInt32.self)
    }
    store(self.version, 4)
    self.rawVector.write(to: memory + 12)
    store(self.lastActualSize, 32)
    store(self.lastCRCDigest, 36)
    var reserved = self.rawReserved
    reserved.storage.6 = 0
    reserved.write(to: memory + 40)
    memory.storeBytes(of: self.flags.littleEndian, toByteOffset: 104, as: UInt64.self)
    store(self.actualSize, 28)
    store(self.crcDigest, 0)
    self.writeSequence(to: memory)
  }

  /// Writes only the sequence number, and the key check's header, which goes with it.
  func writeSequence(to memory: UnsafeMutableRawPointer) {
    memory.storeBytes(of: self.sequence.littleEndian, toByteOffset: 8, as: UInt32.self)
    memory.storeBytes(
      of: self.rawReserved.storage.6,
      toByteOffset: Self.keyCheckHeaderOffset,
      as: UInt64.self
    )
  }

  /// Writes only the last confirmed size and checksum.
  func writeLastConfirmed(to memory: UnsafeMutableRawPointer) {
    memory.storeBytes(of: self.lastActualSize.littleEndian, toByteOffset: 32, as: UInt32.self)
    memory.storeBytes(of: self.lastCRCDigest.littleEndian, toByteOffset: 36, as: UInt32.self)
  }

  /// Writes only the checksum and the size, as `writeCRCAndActualSizeOnly` does.
  func writeCRCAndActualSize(to memory: UnsafeMutableRawPointer) {
    memory.storeBytes(of: self.crcDigest.littleEndian, toByteOffset: 0, as: UInt32.self)
    memory.storeBytes(of: self.actualSize.littleEndian, toByteOffset: 28, as: UInt32.self)
  }
}

extension MemoryFile {
  /// Has `write` change the ``MetaInfo`` that a store's metadata file holds. The file must be mapped.
  @inline(__always)
  mutating func updateMetaInfo(_ write: (UnsafeMutableRawPointer) -> Void) {
    write(self.memory!)
    self.didChange(0..<MetaInfo.size)
  }
}

/// The little-endian 32-bit word at `offset` bytes into `memory`.
private func loadWord(_ memory: UnsafeRawPointer, _ offset: Int) -> UInt32 {
  UInt32(littleEndian: memory.loadUnaligned(fromByteOffset: offset, as: UInt32.self))
}
