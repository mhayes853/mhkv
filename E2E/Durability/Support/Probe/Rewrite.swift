import Foundation

@testable import SwiftMMKV

let rowCount = 5_000

func rewrite(_ root: URL, work: URL) throws {
  let armed = StoreLock(false)
  let path = root.appendingPathComponent("store").path
  var fs = FileSystem.live
  fs.flushToDrive = { fd in
    let result = FileSystem.live.flushToDrive(fd)
    guard result == 0, armed.withLock({ $0 }) else { return result }
    // The number of earlier flushes depends on whether the journal already exists.
    var file = stat()
    var flushed = stat()
    guard stat(path, &file) == 0, fstat(fd, &flushed) == 0 else { return -1 }
    guard file.st_dev == flushed.st_dev, file.st_ino == flushed.st_ino else { return result }

    // Don't return to the writer to publish the replacement checksum. The process alarm
    // still applies if the parent disappears.
    do {
      try Data().write(to: work.appendingPathComponent("flushed"))
    } catch {
      return -1
    }
    while true { pause() }
  }

  let configuration = StoreConfiguration(
    id: "store",
    rootDirectory: root.path,
    isMultiProcess: true,
    fileSystem: fs
  )
  let store = StoreInstance(configuration, root: root.path)
  for index in 0..<rowCount {
    let key = "row-\(index)"
    try check(
      store.set(.int32(Int32(index + 1)), forKey: key, expiresInSeconds: 0),
      "write failed for \(key)"
    )
  }
  try check(store.sync() == true, "initial sync failed")
  for file in ["store", "store.crc"] {
    try FileManager.default.copyItem(
      at: root.appendingPathComponent(file),
      to: work.appendingPathComponent(file)
    )
  }

  armed.withLock { $0 = true }
  _ = store.removeValues(forKeys: ["row-0", "row-1"])
  throw Failure("missed the data flush during removal")
}

func checkRewrite(_ root: URL, work: URL) throws {
  try validate(work)
  let before = try Data(contentsOf: work.appendingPathComponent("store"))
  let after = try Data(contentsOf: root.appendingPathComponent("store"))
  try check(before.prefix(64) != after.prefix(64), "rewrite never changed the data")

  // Activating the journal advances the sequence, leaving all other metadata intact.
  var expected = try metadata(Data(contentsOf: work.appendingPathComponent("store.crc")))
  expected.sequence &+= 1
  let active = try metadata(Data(contentsOf: root.appendingPathComponent("store.crc")))
  try check(active == expected, "missed the active journal or already published new metadata")
  let crc = try checksum(after, size: active.actualSize)
  try check(crc != active.crcDigest, "rewritten data still matches the checkpoint")

  let journal = try Data(contentsOf: root.appendingPathComponent("store.journal"))
  let saved = try metadata(journal)
  try check(saved == active, "journal does not match the active metadata")
  let offset = MetaInfo.size + 4
  let size = 4 + Int(active.actualSize)
  try check(journal.count >= offset + size, "incomplete journal")
  let length = journal.withUnsafeBytes {
    UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: MetaInfo.size, as: UInt32.self))
  }
  try check(
    Int(length) == size && journal[offset..<(offset + size)] == before.prefix(size),
    "journal did not save the synced data"
  )
  print("  SIGKILL verified between the data flush and metadata publication")
}
