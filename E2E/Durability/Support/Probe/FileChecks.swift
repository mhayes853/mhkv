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

// A retained journal can have unused bytes left over from a larger rewrite.
private func journalImage(_ root: URL) throws -> (MMKVFileMetadata, Data) {
  let journal = try Data(contentsOf: root.appendingPathComponent("store.journal"))
  let saved = try metadata(journal)
  let offset = MMKVFileMetadata.size + 4
  let size = 4 + saved.actualSize
  try check(journal.count >= offset + size, "incomplete journal")
  let length = journal.withUnsafeBytes {
    UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: MMKVFileMetadata.size, as: UInt32.self))
  }
  try check(Int(length) == size, "incorrect journal length")
  let image = journal.subdata(in: offset..<(offset + size))
  try check(image.withUnsafeBytes(saved.matches), "invalid journal checksum")
  return (saved, image)
}

func checkRewrite(_ root: URL, work: URL, compact: Bool) throws {
  try validate(work)
  let before = try Data(contentsOf: work.appendingPathComponent("store"))
  let after = try Data(contentsOf: root.appendingPathComponent("store"))
  var expected = try metadata(Data(contentsOf: work.appendingPathComponent("store.crc")))
  expected.sequence &+= 1
  let bytes = try Data(contentsOf: root.appendingPathComponent("store.crc"))
  let active = try metadata(bytes)
  let (saved, image) = try journalImage(root)
  try check(saved == active, "journal does not match the active metadata")
  try checkMismatch(data: after, metadata: bytes)

  // Automatic compaction journals the overwrites appended since sync as well.
  if compact {
    try check(active.sequence == expected.sequence, "missed the first compaction")
    try check(active.actualSize > expected.actualSize, "no overwrites before compaction")
  } else {
    try check(active == expected, "missed the active journal or already published new metadata")
    try check(before.prefix(64) != after.prefix(64), "rewrite never changed the data")
  }
  let size = 4 + expected.actualSize
  try check(image.prefix(size) == before.prefix(size), "journal did not save the synced data")
  print("  SIGKILL verified between the data flush and metadata publication")
}

func partialRewrite(_ root: URL, work: URL) throws {
  // Model an interrupted copy on the frozen removal fixture, before any reader opens it.
  let before = try Data(contentsOf: work.appendingPathComponent("store"))
  let bytes = try Data(contentsOf: root.appendingPathComponent("store.crc"))
  let size = 4 + (try metadata(bytes)).actualSize
  let file = root.appendingPathComponent("store")
  let after = try Data(contentsOf: file)
  try check(size <= before.count && size <= after.count, "truncated rewrite fixture")
  let split = size / 2
  var mixed = after
  mixed.replaceSubrange(split..<size, with: before[split..<size])
  try check(mixed != after && mixed.prefix(size) != before.prefix(size), "copy was not partial")
  try checkMismatch(data: mixed, metadata: bytes)
  try mixed.write(to: file)
}

func checkRetiredJournal(_ root: URL, before: Data) throws {
  let (saved, image) = try journalImage(root)
  let current = try metadata(Data(contentsOf: root.appendingPathComponent("store.crc")))
  try check(saved.sequence &+ 1 == current.sequence, "expected the preceding retired journal")
  try check(image == before.prefix(image.count), "journal lost the pre-removal data")
}
