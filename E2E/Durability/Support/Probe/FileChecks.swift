import Foundation
@_spi(DurabilityTesting) import SwiftMMKV

// Validate the published prefix without opening the store or running recovery again.
private func metadata(_ bytes: Data) throws -> MMKVFileMetadata {
  guard let meta = bytes.withUnsafeBytes(MMKVFileMetadata.init) else {
    throw Failure("truncated metadata")
  }
  return meta
}

func validate(_ root: URL, empty: Bool = false) throws {
  let meta = try metadata(Data(contentsOf: root.appendingPathComponent("store.crc")))
  let data = try Data(contentsOf: root.appendingPathComponent("store"))
  try check(
    (meta.actualSize == 0) == empty && data.withUnsafeBytes(meta.matches),
    "invalid published data or checksum"
  )
}

func checkMismatch(data: Data, metadata bytes: Data) throws {
  let meta = try metadata(bytes)
  try check(data.count >= 4 + meta.actualSize, "published length exceeds data file")
  try check(!data.withUnsafeBytes(meta.matches), "data still matches the published checksum")
}

func checkRewrite(_ root: URL, work: URL) throws {
  try validate(work)
  let before = try Data(contentsOf: work.appendingPathComponent("store"))
  let after = try Data(contentsOf: root.appendingPathComponent("store"))
  try check(before.prefix(64) != after.prefix(64), "rewrite never changed the data")

  // Activating the journal advances the sequence, leaving all other metadata intact.
  var expected = try metadata(Data(contentsOf: work.appendingPathComponent("store.crc")))
  expected.sequence &+= 1
  let bytes = try Data(contentsOf: root.appendingPathComponent("store.crc"))
  let active = try metadata(bytes)
  try check(active == expected, "missed the active journal or already published new metadata")
  try checkMismatch(data: after, metadata: bytes)

  let journal = try Data(contentsOf: root.appendingPathComponent("store.journal"))
  let saved = try metadata(journal)
  try check(saved == active, "journal does not match the active metadata")
  let offset = MMKVFileMetadata.size + 4
  let size = 4 + active.actualSize
  try check(journal.count >= offset + size, "incomplete journal")
  let length = journal.withUnsafeBytes {
    UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: MMKVFileMetadata.size, as: UInt32.self))
  }
  try check(
    Int(length) == size && journal[offset..<(offset + size)] == before.prefix(size),
    "journal did not save the synced data"
  )
  print("  SIGKILL verified between the data flush and metadata publication")
}
