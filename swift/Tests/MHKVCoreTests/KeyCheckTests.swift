import Foundation
import Testing

@testable import MHKV

/// Telling a wrong key from the metadata, where the data alone can decode with one by chance.
@Suite struct KeyCheckTests {
  private static let key = Array("the right key".utf8)

  @Test func `A Wrong Key That Decodes The Data By Chance Is Refused`() throws {
    let root = temporaryDirectory()
    fill(makeStore(root: root, key: Self.key))
    let meta = try readMeta(root)
    #expect(meta.keyCheck != nil)

    // The same store as earlier versions and the C++ core leave it, to find such keys with.
    let unchecked = temporaryDirectory()
    var withoutCheck = meta
    withoutCheck.recordKeyCheck(of: nil)
    try writeFiles(from: root, meta: withoutCheck, to: unchecked)
    let data = try readFile(atPath: "\(root)/store")[4..<(4 + Int(meta.actualSize))]
    var decoding = [[UInt8]]()
    for index in 0..<50_000 where decoding.count < 3 {
      let wrong = Array("wrong \(index)".utf8)
      // Opening a store for every key would take a minute on an iOS simulator.
      if canDecode(Array(data), key: wrong, iv: meta.rawVector),
        !makeStore(root: unchecked, key: wrong).hasWrongKey
      {
        decoding.append(wrong)
      }
    }
    #expect(!decoding.isEmpty)

    let files = try readFiles(root)
    for wrong in decoding {
      let store = makeStore(root: root, key: wrong)
      #expect(store.loadAndCheckForWrongEncryptionKey())
      #expect(!store.set(.int32(1), forKey: "other", expiresInSeconds: 0))
    }
    #expect(try readFiles(root) == files)
    expectFilled(makeStore(root: root, key: Self.key))
  }

  @Test func `The Check Is Of The Key And Not Only Its Bytes`() throws {
    let root = temporaryDirectory()
    fill(makeStore(root: root, key: Self.key))
    #expect(makeStore(root: root, key: Self.key, isAES256: true).hasWrongKey)
    #expect(makeStore(root: root, key: nil).hasWrongKey)
    #expect(!makeStore(root: root, key: Self.key).hasWrongKey)
  }

  @Test func `A Key Is Refused For Data That Was Never Encrypted`() throws {
    let root = temporaryDirectory()
    fill(makeStore(root: root, key: nil))
    let files = try readFiles(root)
    for index in 0..<20 {
      #expect(makeStore(root: root, key: Array("key \(index)".utf8)).hasWrongKey)
    }
    #expect(try readFiles(root) == files)
    expectFilled(makeStore(root: root, key: nil))
  }

  /// Every way to write a store leaves a check that its key passes and others do not.
  @Test(arguments: [false, true])
  func `The Check Follows Every Kind Of Write`(isMultiProcess: Bool) throws {
    let root = temporaryDirectory()
    var key = Self.key
    let store = makeStore(root: root, key: key, isMultiProcess: isMultiProcess)
    func expectChecked(_ step: Comment) throws {
      #expect(try readMeta(root).keyCheck != nil, step)
      #expect(makeStore(root: root, key: [9], isMultiProcess: isMultiProcess).hasWrongKey, step)
      expectFilled(makeStore(root: root, key: key, isMultiProcess: isMultiProcess), step)
    }

    fill(store)
    try expectChecked("written")
    for index in 0..<2_000 {
      _ = store.set(.int32(Int32(index)), forKey: "counter", expiresInSeconds: 0)
    }
    try expectChecked("overwritten until compacted")
    _ = store.removeValues(forKeys: ["counter"])
    try expectChecked("removed from")
    store.trim()
    try expectChecked("trimmed")
    store.sync(synchronously: true)
    try expectChecked("synced")
    key = Array("another key".utf8)
    #expect(store.rekey(key: key, isAES256: false) == true)
    try expectChecked("rekeyed")
    _ = store.set(.int32(1), forKey: "expiring", expiresInSeconds: 3_600)
    try expectChecked("given expiry")

    #expect(store.rekey(key: nil, isAES256: false) == true)
    #expect(try readMeta(root).keyCheck == nil)
    expectFilled(makeStore(root: root, key: nil, isMultiProcess: isMultiProcess))
    #expect(store.rekey(key: key, isAES256: false) == true)
    try expectChecked("encrypted again")
  }

  @Test func `An Emptied Store Takes Any Key`() throws {
    let root = temporaryDirectory()
    let store = makeStore(root: root, key: Self.key)
    fill(store)
    store.clearAll()
    #expect(try readMeta(root).keyCheck == nil)

    let other = makeStore(root: root, key: [1, 2, 3])
    #expect(!other.hasWrongKey)
    fill(other)
    expectFilled(makeStore(root: root, key: [1, 2, 3]))
    #expect(makeStore(root: root, key: Self.key).hasWrongKey)
  }

  @Test func `A Restored Store Has The Check Of Its Backup`() throws {
    let source = temporaryDirectory()
    fill(makeStore(root: source, key: Self.key))
    let snapshot = try #require(StoreSnapshot(paths: StorePaths(id: "store", root: source)))

    let root = temporaryDirectory()
    let store = makeStore(root: root, key: Self.key)
    _ = store.set(.int32(1), forKey: "old", expiresInSeconds: 0)
    #expect(store.withState { $0.restore(snapshot) })

    #expect(try readMeta(root).keyCheck != nil)
    expectFilled(makeStore(root: root, key: Self.key))
    #expect(makeStore(root: root, key: [9]).hasWrongKey)
  }

  @Test func `A Check Counts Only Under The Sequence Number It Was Recorded With`() throws {
    let root = temporaryDirectory()
    fill(makeStore(root: root, key: Self.key))
    let meta = try readMeta(root)

    var moved = meta
    moved.moveToSequence(meta.sequence &+ 1)
    #expect(moved.keyCheck == meta.keyCheck)
    // What the C++ core does: it knows the sequence number and copies the rest back.
    var rewritten = meta
    rewritten.sequence &+= 1
    #expect(rewritten.keyCheck == nil)
    #expect(!rewritten.rulesOut(nil))
    #expect(!rewritten.rulesOut(AESCryptor(key: [9], isAES256: false)))
    // A check that stopped counting does not start again by moving on.
    rewritten.moveToSequence(meta.sequence &+ 2)
    #expect(rewritten.keyCheck == nil)
  }

  @Test func `The Check Takes Only The Last Reserved Words`() throws {
    let root = temporaryDirectory()
    fill(makeStore(root: root, key: Self.key))
    let bytes = try readFile(atPath: "\(root)/store.crc")
    #expect(bytes[40..<88].allSatisfy { $0 == 0 })
    #expect(Array(bytes[88..<92]) == Array("SCK1".utf8))
    #expect(bytes[92..<96] == bytes[8..<12])

    var written = [UInt8](repeating: 0xaa, count: MetaInfo.size)
    let meta = try readMeta(root)
    written.withUnsafeMutableBytes { meta.write(to: $0.baseAddress!) }
    #expect(written == Array(bytes.prefix(MetaInfo.size)))
  }

  /// The check must not be the keystream of the data's first block, which would decrypt it.
  @Test func `The Check Does Not Give Away The Keystream`() throws {
    let crypter = AESCryptor(key: Self.key, isAES256: false)
    let iv = AESCryptor.randomIVBytes()
    var zeros = [UInt8](repeating: 0, count: 16)
    var stream = crypter
    stream.resetIV(iv)
    zeros.withUnsafeMutableBytes { stream.encrypt($0.baseAddress!, $0.baseAddress!, count: 16) }
    let check = crypter.keyCheck(iv: iv)
    #expect(zeros.withUnsafeBytes { $0.loadUnaligned(as: UInt64.self) } != check)
  }
}

// MARK: - Helpers

extension StoreInstance {
  fileprivate var hasWrongKey: Bool { self.loadAndCheckForWrongEncryptionKey() }
}

private func makeStore(
  root: String,
  key: [UInt8]?,
  isAES256: Bool = false,
  isMultiProcess: Bool = false
) -> StoreInstance {
  StoreInstance(
    StoreConfiguration(
      id: "store",
      rootDirectory: root,
      isMultiProcess: isMultiProcess,
      encryptionKey: key,
      isAES256: isAES256
    ),
    root: root
  )
}

/// Whether `data` decrypted with `key` reads as records from its start to its end.
private func canDecode(_ data: [UInt8], key: [UInt8], iv: InlineBytes16) -> Bool {
  var crypter = AESCryptor(key: key, isAES256: false)
  crypter.resetIV(iv)
  var plain = data
  return plain.withUnsafeMutableBytes { bytes in
    crypter.decrypt(bytes.baseAddress!, bytes.baseAddress!, count: bytes.count)
    var index = RecordIndex()
    return RecordDecoding.decode(UnsafeRawBufferPointer(bytes), into: &index, greedy: false)
  }
}

private func fill(_ store: StoreInstance) {
  for index in 0..<3 {
    #expect(store.set(.int32(Int32(index)), forKey: "key-\(index)", expiresInSeconds: 0))
  }
}

private func expectFilled(
  _ store: StoreInstance,
  _ comment: Comment? = nil,
  sourceLocation: SourceLocation = #_sourceLocation
) {
  for index in 0..<3 {
    #expect(
      store.int32(forKey: "key-\(index)") == Int32(index),
      comment,
      sourceLocation: sourceLocation
    )
  }
}

private func readMeta(_ root: String) throws -> MetaInfo {
  try readFile(atPath: "\(root)/store.crc")
    .withUnsafeBytes { MetaInfo(reading: $0.baseAddress!) }
}

private func readFiles(_ root: String) throws -> [[UInt8]] {
  [try readFile(atPath: "\(root)/store"), try readFile(atPath: "\(root)/store.crc")]
}

private func writeFiles(from source: String, meta: MetaInfo, to root: String) throws {
  try writeFile(readFile(atPath: "\(source)/store"), atPath: "\(root)/store")
  var bytes = try readFile(atPath: "\(source)/store.crc")
  bytes.withUnsafeMutableBytes { meta.write(to: $0.baseAddress!) }
  try writeFile(bytes, atPath: "\(root)/store.crc")
}
