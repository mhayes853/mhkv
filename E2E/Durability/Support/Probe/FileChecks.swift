import Foundation
@_spi(DurabilityTesting) import SwiftMMKV

// Validate the published prefix without opening the store or running recovery again.
func metadata(_ bytes: Data) throws -> MMKVFileMetadata {
  guard let meta = bytes.withUnsafeBytes(MMKVFileMetadata.init) else {
    throw Failure("truncated metadata")
  }
  return meta
}

@discardableResult
func validate(_ root: URL, empty: Bool = false) throws -> (MMKVFileMetadata, Data) {
  let meta = try metadata(Data(contentsOf: root.appendingPathComponent("store.crc")))
  let data = try Data(contentsOf: root.appendingPathComponent("store"))
  try check(
    (meta.actualSize == 0) == empty && data.withUnsafeBytes(meta.matches),
    "invalid published data or checksum"
  )
  return (meta, data)
}

func checkMismatch(_ data: Data, against meta: MMKVFileMetadata) throws {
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

func checkRewrite(_ root: URL, work: URL, scenario: RewriteScenario) throws {
  let (checkpoint, before) = try validate(work)
  var expected = checkpoint
  expected.sequence &+= 1
  let file = root.appendingPathComponent("store")
  let after = try Data(contentsOf: file)
  let active = try metadata(Data(contentsOf: root.appendingPathComponent("store.crc")))
  let (saved, image) = try journalImage(root)
  try check(saved == active, "journal does not match the active metadata")
  try checkMismatch(after, against: active)

  // Automatic compaction journals the overwrites appended since sync as well.
  if scenario == .compact {
    try check(active.sequence == expected.sequence, "missed the first compaction")
    try check(active.actualSize > expected.actualSize, "no overwrites before compaction")
  } else {
    try check(active == expected, "missed the active journal or already published new metadata")
    try check(before.prefix(64) != after.prefix(64), "rewrite never changed the data")
  }
  let size = 4 + expected.actualSize
  try check(image.prefix(size) == before.prefix(size), "journal did not save the synced data")
  print("  SIGKILL verified between the data flush and metadata publication")

  if scenario == .partial {
    // Construct the mixed file only after checking both complete images.
    let split = size / 2
    var mixed = after
    mixed.replaceSubrange(split..<size, with: before[split..<size])
    try check(mixed != after && mixed.prefix(size) != before.prefix(size), "copy was not partial")
    try checkMismatch(mixed, against: active)
    try mixed.write(to: file)
  }
}

func checkRetiredJournal(_ root: URL, before: Data) throws {
  let (saved, image) = try journalImage(root)
  let current = try metadata(Data(contentsOf: root.appendingPathComponent("store.crc")))
  try check(saved.sequence &+ 1 == current.sequence, "expected the preceding retired journal")
  try check(image == before.prefix(image.count), "journal lost the pre-removal data")
}
