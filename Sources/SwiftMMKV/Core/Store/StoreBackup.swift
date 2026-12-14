#if canImport(Darwin)
  import Darwin
#elseif canImport(Android)
  import Android
#elseif canImport(Glibc)
  import Glibc
#elseif canImport(Musl)
  import Musl
#endif

// Copying stores to and from a backup directory, from MMKV's backupOneToDirectory,
// backupAllToDirectory, restoreOneFromDirectory, and restoreAllFromDirectory in MMKV.cpp, its
// static isFileValid in MMKV_IO.cpp, and copyFile and copyFileContent in MemoryFile.cpp.
//
// A backup is a copy of a store's two files under the same names, taken with the store's file
// lock held, so a backup directory is itself a directory of stores.

extension StoreStorage {
  // MARK: - Validity

  /// Whether the checksum the store's metadata file records matches its data file
  /// (`isFileValid`). A store with no data file has nothing that could be wrong.
  static func isValid(id: String, rootDirectory: String) -> Bool {
    guard !id.isEmpty, !rootDirectory.isEmpty else { return false }
    return StoreRegistry.withLock {
      let root = StorePaths.normalizedRoot(rootDirectory)
      guard let paths = Self.paths(id: id, root: root), let dataPath = paths.data else {
        return true
      }
      guard let metaPath = paths.meta, let meta = readWholeFile(atPath: metaPath),
        meta.count >= MetaInfo.size, let data = readWholeFile(atPath: dataPath),
        data.count >= fixed32Size
      else {
        return false
      }
      let metaInfo = meta.withUnsafeBytes { MetaInfo(reading: $0.baseAddress!) }
      return data.withUnsafeBytes { data in
        let actualSize =
          metaInfo.version >= MetaInfo.Version.actualSize
          ? Int(metaInfo.actualSize)
          : Int(UInt32(littleEndian: data.loadUnaligned(as: UInt32.self)))
        guard actualSize <= data.count - fixed32Size else { return false }
        let contents = UnsafeRawBufferPointer(rebasing: data[fixed32Size..<fixed32Size + actualSize])
        return CRC32.checksum(0, contents) == metaInfo.crcDigest
      }
    }
  }

  // MARK: - Backing up

  /// Copies a store's files into `backupDirectory`, flushing the store first if it is open
  /// (`backupOneToDirectory`).
  ///
  /// - Returns: Whether the files were copied. Copying a directory onto itself counts.
  static func backUp(id: String, rootDirectory: String, to backupDirectory: String) -> Bool {
    guard !id.isEmpty, !rootDirectory.isEmpty, !backupDirectory.isEmpty else { return false }
    let root = StorePaths.normalizedRoot(rootDirectory)
    let backup = StorePaths.normalizedRoot(backupDirectory)
    if Self.isSameDirectory(root, backup) {
      return true
    }
    guard let sourcePath = Self.existingDataPath(id: id, root: root) else {
      Log.warning("file with ID [\(id)] not exist in path [\(root)]")
      return false
    }
    return Self.backUp(dataPath: sourcePath, to: Self.makeDataPath(id: id, root: backup))
  }

  /// Copies every store in `rootDirectory` into `backupDirectory` (`backupAllToDirectory`).
  ///
  /// - Returns: The number of stores copied.
  static func backUpAll(rootDirectory: String, to backupDirectory: String) -> Int {
    guard !rootDirectory.isEmpty, !backupDirectory.isEmpty else { return 0 }
    let root = StorePaths.normalizedRoot(rootDirectory)
    let backup = StorePaths.normalizedRoot(backupDirectory)
    if Self.isSameDirectory(root, backup) {
      return 0
    }
    return Self.forEachStore(in: root, copiedTo: backup, Self.backUp(dataPath:to:))
  }

  private static func backUp(dataPath: String, to destination: String) -> Bool {
    Log.info("backup one mmkv from [\(dataPath)] to [\(destination)]")
    return StoreRegistry.withInstance(atDataPath: dataPath) { instance in
      instance.backUp(to: destination)
    } closed: {
      let metaPath = StorePaths.metaPath(dataPath: dataPath)
      let descriptor = open(metaPath, O_RDONLY | O_CLOEXEC)
      guard descriptor >= 0 else { return false }
      defer { close(descriptor) }
      // Every opener of the store locks its metadata file to write.
      let fileLock = FileLock(descriptor: descriptor)
      fileLock.lock(.shared)
      defer { fileLock.unlock(.shared) }
      return copyStoreFiles(dataPath: dataPath, metaPath: metaPath, to: destination)
    }
  }

  // MARK: - Restoring

  /// Overwrites a store's files with their copies in `backupDirectory`, and has the store load
  /// them if it is open (`restoreOneFromDirectory`).
  ///
  /// The files are overwritten, not replaced, so that other processes with the store open see
  /// the new contents.
  ///
  /// - Returns: Whether the files were overwritten. Copying a directory onto itself counts.
  static func restore(
    id: String,
    rootDirectory: String,
    from backupDirectory: String
  ) -> Bool {
    guard !id.isEmpty, !rootDirectory.isEmpty, !backupDirectory.isEmpty else { return false }
    let root = StorePaths.normalizedRoot(rootDirectory)
    let backup = StorePaths.normalizedRoot(backupDirectory)
    if Self.isSameDirectory(root, backup) {
      return true
    }
    makeDirectories(root)
    var destination = Self.makeDataPath(id: id, root: root)
    #if os(Android)
      if Self.tryMigrateLegacyFiles(id: id, root: root) == .oldToNewMigrateFail {
        destination = StorePaths.dataPath(id: Self.legacyID(id: id, root: root), root: root)
      }
    #endif
    return Self.restore(dataPath: StorePaths.dataPath(id: id, root: backup), to: destination)
  }

  /// Overwrites every store that has a copy in `backupDirectory` (`restoreAllFromDirectory`).
  ///
  /// - Returns: The number of stores overwritten.
  static func restoreAll(rootDirectory: String, from backupDirectory: String) -> Int {
    guard !rootDirectory.isEmpty, !backupDirectory.isEmpty else { return 0 }
    let root = StorePaths.normalizedRoot(rootDirectory)
    let backup = StorePaths.normalizedRoot(backupDirectory)
    if Self.isSameDirectory(root, backup) {
      return 0
    }
    return Self.forEachStore(in: backup, copiedTo: root, Self.restore(dataPath:to:))
  }

  private static func restore(dataPath source: String, to destination: String) -> Bool {
    let sourceMetaPath = StorePaths.metaPath(dataPath: source)
    // What a restore needs of its source (`isValidRestoreSource`).
    guard let dataSize = FileSystem.live.fileSizeAtPath(source), dataSize >= fixed32Size,
      let meta = readWholeFile(atPath: sourceMetaPath), meta.count >= MetaInfo.size
    else {
      return false
    }
    Log.info("restore one mmkv from [\(source)] to [\(destination)]")
    return StoreRegistry.withInstance(atDataPath: destination) { instance in
      instance.restore(fromDataPath: source, meta: meta)
    } closed: {
      let metaPath = StorePaths.metaPath(dataPath: destination)
      let descriptor = open(metaPath, O_RDWR | O_CREAT | O_CLOEXEC, S_IRWXU)
      guard descriptor >= 0 else { return false }
      defer { close(descriptor) }
      let fileLock = FileLock(descriptor: descriptor)
      fileLock.lock(.exclusive)
      defer { fileLock.unlock(.exclusive) }
      // The journal of a rewrite the old data never finished says nothing about the new data.
      _ = unlink(StorePaths.journalPath(dataPath: destination))
      let dataDescriptor = open(destination, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, S_IRWXU)
      guard dataDescriptor >= 0 else { return false }
      defer { close(dataDescriptor) }
      return copyContents(ofFileAtPath: source, to: dataDescriptor, truncating: false)
        && copyContents(ofFileAtPath: sourceMetaPath, to: descriptor, truncating: true)
    }
  }

  // MARK: - Paths

  /// The path of the data file of the store with this identifier, if it has one, which on
  /// Android may be under the name an older MMKV gave it.
  private static func existingDataPath(id: String, root: String) -> String? {
    #if os(Android)
      switch Self.tryMigrateLegacyFiles(id: id, root: root) {
      case .noneExist: return nil
      case .oldToNewMigrateFail:
        return StorePaths.dataPath(id: Self.legacyID(id: id, root: root), root: root)
      default: break
      }
    #endif
    return StorePaths.dataPath(id: id, root: root)
  }

  /// The path the data file of the store with this identifier has in `root`, after making the
  /// directories it is in.
  private static func makeDataPath(id: String, root: String) -> String {
    let relative = StorePaths.relativeDataPath(id: id)
    makeDirectories(
      relative.isSpecial ? "\(root)/\(StorePaths.specialCharacterDirectoryName)" : root
    )
    return "\(root)/\(relative.path)"
  }

  private static func isSameDirectory(_ left: String, _ right: String) -> Bool {
    left == right
      || FileIdentity(path: left).map { $0 == FileIdentity(path: right) } ?? false
  }

  /// Calls `copy` with the data file of every store in `source`, and of every store whose
  /// identifier is not a file name, and where that file goes in `destination`.
  ///
  /// - Returns: The number of stores `copy` returned `true` for.
  private static func forEachStore(
    in source: String,
    copiedTo destination: String,
    _ copy: (_ dataPath: String, _ destination: String) -> Bool
  ) -> Int {
    var count = 0
    for directory in ["", "/\(StorePaths.specialCharacterDirectoryName)"] {
      let (sourceDirectory, destinationDirectory) = (source + directory, destination + directory)
      let names = Set(fileNames(inDirectoryAtPath: sourceDirectory) ?? [])
        .filter { isRegularFile(atPath: "\(sourceDirectory)/\($0)") }
      // A store is a file with a metadata file beside it.
      let stores = names.filter { names.contains(StorePaths.metaPath(dataPath: $0)) }
      guard !stores.isEmpty else { continue }
      makeDirectories(destinationDirectory)
      for name in stores
      where copy("\(sourceDirectory)/\(name)", "\(destinationDirectory)/\(name)") {
        count += 1
      }
    }
    return count
  }
}

// MARK: - Open stores

extension StoreInstance {
  /// Copies this store's files to `destination` and the metadata file beside it, with the store
  /// flushed and its shared file lock held.
  fileprivate func backUp(to destination: String) -> Bool {
    self.withState { state in
      state.lockProcess(.shared)
      defer { state.unlockProcess(.shared) }
      state.sync()
      return copyStoreFiles(dataPath: state.path, metaPath: state.crcPath, to: destination)
    }
  }

  /// Overwrites this store's files with the data file at `source` and the metadata `meta`, with
  /// its exclusive file lock held, and has the next operation load them.
  fileprivate func restore(fromDataPath source: String, meta: [UInt8]) -> Bool {
    self.withState { state in
      state.lockProcess(.exclusive)
      defer { state.unlockProcess(.exclusive) }
      guard !state.isReadOnly, state.metaFile.isFileValid, let metaMemory = state.metaFile.memory
      else {
        return false
      }
      state.sync()
      // The journal of a rewrite the old data never finished says nothing about the new data.
      state.closeRewriteJournal()
      _ = state.fileSystem.unlink(state.journalPath)
      let didCopy = copyContents(
        ofFileAtPath: source,
        to: state.file.fileDescriptor,
        truncating: true
      )
      state.file.cleanMayflyFD()
      if didCopy {
        meta.withUnsafeBytes { metaMemory.copyMemory(from: $0.baseAddress!, byteCount: MetaInfo.size) }
      }
      state.clearMemoryCache()
      // An instance that has not loaded yet skips that, but may have mapped the file, whose size
      // has changed.
      state.file.clearMemoryCache()
      return didCopy
    }
  }
}

// MARK: - Copying files

/// Copies a store's two files to `destination` and the metadata file beside it.
private func copyStoreFiles(dataPath: String, metaPath: String, to destination: String) -> Bool {
  // A journal left beside an earlier copy says nothing about this one, and a load would take it
  // for the journal of a rewrite that never finished.
  _ = unlink(StorePaths.journalPath(dataPath: destination))
  return copyFile(atPath: dataPath, to: destination)
    && copyFile(atPath: metaPath, to: StorePaths.metaPath(dataPath: destination))
}

/// Copies the file at `source` to `destination`, which only ever holds the whole of an earlier
/// copy or of this one (`copyFile`).
///
/// The copy is made beside `destination` and renamed over it. MMKV makes it in the temporary
/// directory instead, and when that is on another volume, where a rename fails, copies it a
/// second time, over the destination in place.
private func copyFile(atPath source: String, to destination: String) -> Bool {
  var template = Array("\(destination).XXXXXX".utf8CString)
  let descriptor = template.withUnsafeMutableBufferPointer { mkstemp($0.baseAddress!) }
  guard descriptor >= 0 else {
    Log.error("fail to create a temporary file beside [\(destination)], errno: \(errno)")
    return false
  }
  let temporaryPath = template.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
  let didCopy = copyContents(ofFileAtPath: source, to: descriptor, truncating: false)
  close(descriptor)
  guard didCopy, rename(temporaryPath, destination) == 0 else {
    if didCopy {
      Log.error("fail to rename [\(temporaryPath)] to [\(destination)], errno: \(errno)")
    }
    _ = unlink(temporaryPath)
    return false
  }
  return true
}

/// Writes the contents of the file at `source` to `descriptor`, from its start
/// (`copyFileContent`).
///
/// - Parameter truncating: Whether to cut the file off where the contents end, for a file that
///   may have been longer.
private func copyContents(
  ofFileAtPath source: String,
  to descriptor: Int32,
  truncating: Bool
) -> Bool {
  guard descriptor >= 0 else { return false }
  let sourceDescriptor = open(source, O_RDONLY | O_CLOEXEC)
  guard sourceDescriptor >= 0 else { return false }
  defer { close(sourceDescriptor) }
  guard lseek(descriptor, 0, SEEK_SET) >= 0 else { return false }
  var total = 0
  let didCopy = withUnsafeTemporaryAllocation(byteCount: 64 * 1_024, alignment: 16) { buffer in
    while true {
      let count = read(sourceDescriptor, buffer.baseAddress!, buffer.count)
      if count == 0 {
        return true
      }
      guard count > 0 else {
        if errno == EINTR { continue }
        Log.error("fail to read file [\(source)], errno: \(errno)")
        return false
      }
      var written = 0
      while written < count {
        let result = write(descriptor, buffer.baseAddress! + written, count - written)
        guard result > 0 else {
          if result < 0 && errno == EINTR { continue }
          Log.error("fail to write a copy of [\(source)], errno: \(errno)")
          return false
        }
        written += result
      }
      total += count
    }
  }
  guard didCopy else { return false }
  if truncating && ftruncate(descriptor, off_t(total)) != 0 {
    Log.error("fail to truncate a copy of [\(source)] to \(total), errno: \(errno)")
    return false
  }
  return true
}

/// The contents of the file at `path`, or `nil` if it cannot be read.
private func readWholeFile(atPath path: String) -> [UInt8]? {
  let descriptor = open(path, O_RDONLY | O_CLOEXEC)
  guard descriptor >= 0 else { return nil }
  defer { close(descriptor) }
  var contents = [UInt8]()
  var chunk = [UInt8](repeating: 0, count: 64 * 1_024)
  while true {
    let count = chunk.withUnsafeMutableBytes { read(descriptor, $0.baseAddress!, $0.count) }
    if count == 0 {
      return contents
    }
    guard count > 0 else {
      if errno == EINTR { continue }
      return nil
    }
    contents.append(contentsOf: chunk[..<count])
  }
}
