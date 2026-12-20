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

  /// Whether the store with `id` in `directory` exists and its checksum matches its data
  /// (`isFileValid`).
  static func isValid(id: MMKVStore.ID, in directory: MMKVDirectory) -> Bool {
    guard !id.rawValue.isEmpty, !directory.path.isEmpty else { return false }
    let root = StorePaths.normalizedRoot(directory.path)
    guard let paths = StorePaths.resolve(id: id.rawValue, root: root), paths.isComplete else {
      return false
    }
    return StoreSnapshot(paths: paths) != nil
  }

  // MARK: - Backing up

  /// Copies the store with `id` in `directory` into `backup`, flushing it first if it is open
  /// (`backupOneToDirectory`).
  ///
  /// - Returns: Whether there was a store to copy.
  static func backUp(
    id: MMKVStore.ID,
    in directory: MMKVDirectory,
    to backup: MMKVDirectory
  ) throws(MMKVError) -> Bool {
    let (root, backupRoot) = try Self.distinctRoots(directory, backup)
    guard !id.rawValue.isEmpty, !directory.path.isEmpty,
      let source = StorePaths.resolve(id: id.rawValue, root: root), source.isComplete
    else { return false }
    if Self.openStore(id: id.rawValue, inRoot: backupRoot) != nil {
      throw MMKVErrors.storeIsOpen(id: id, directory: backup)
    }
    let stores = Self.openStore(id: id.rawValue, inRoot: root).map { [$0] } ?? []
    let didBackUp = try Self.entering(stores) { _ in
      guard !backup.path.isEmpty,
        let destination = StorePaths.resolve(id: id.rawValue, root: backupRoot)
      else { return false }
      return Self.backUp(source, to: destination)
    }
    guard didBackUp else {
      throw MMKVErrors.backupFailed(id: id, directory: directory, backup: backup)
    }
    return true
  }

  /// Copies every store in `directory` into `backup` (`backupAllToDirectory`).
  ///
  /// - Returns: The number of stores copied.
  static func backUpAll(
    in directory: MMKVDirectory,
    to backup: MMKVDirectory
  ) throws(MMKVError) -> Int {
    let (root, backupRoot) = try Self.distinctRoots(directory, backup)
    let openInBackup = Self.openStores(inRoot: backupRoot).map { MMKVStore.ID(rawValue: $0.id) }
      .sorted()
    guard openInBackup.isEmpty else {
      throw MMKVErrors.storesAreOpen(ids: openInBackup, directory: backup)
    }
    let sources = try Self.relativePaths(in: directory).map { StorePaths(relativePath: $0, root: root) }
    let storeCount = sources.count
    guard storeCount > 0 else { return 0 }
    let count = try Self.entering(Self.openStores(inRoot: root)) { _ in
      guard !directory.path.isEmpty, !backup.path.isEmpty else { return 0 }
      return sources.count { source in
        guard let destination = source.destination(in: backupRoot) else { return false }
        return Self.backUp(source, to: destination)
      }
    }
    guard count >= storeCount else {
      throw MMKVErrors.storesNotBackedUp(
        count: storeCount - count,
        directory: directory,
        backup: backup
      )
    }
    return count
  }

  private static func backUp(_ source: StorePaths, to destination: StorePaths) -> Bool {
    guard source.isUnambiguous, makeDirectories(destination.directory) else { return false }
    return StoreRegistry.withInstance(atDataPath: source.data) { instance in
      instance.backUp(to: destination)
    } closed: {
      let metaPath = source.meta
      let descriptor = open(metaPath, O_RDONLY | O_CLOEXEC)
      guard descriptor >= 0 else { return false }
      defer { close(descriptor) }
      // Every opener of the store locks its metadata file to write.
      let fileLock = FileLock(descriptor: descriptor)
      guard fileLock.lock(.shared) else { return false }
      defer { fileLock.unlock(.shared) }
      return copyStoreFiles(source, to: destination)
    }
  }

  // MARK: - Restoring

  /// Overwrites the store with `id` in `directory` with its copy in `backup`, reloads it if it
  /// is open, and tells its listeners (`restoreOneFromDirectory`).
  ///
  /// - Returns: Whether `backup` held a store to copy.
  static func restore(
    id: MMKVStore.ID,
    in directory: MMKVDirectory,
    from backup: MMKVDirectory
  ) throws(MMKVError) -> Bool {
    let (root, backupRoot) = try Self.distinctRoots(directory, backup)
    guard !id.rawValue.isEmpty, !backup.path.isEmpty,
      let source = StorePaths.resolve(id: id.rawValue, root: backupRoot), source.isComplete
    else { return false }
    guard let snapshot = StoreSnapshot(paths: source) else {
      throw MMKVErrors.backupInvalid(id: id, backup: backup)
    }
    let openStore = Self.openStore(id: id.rawValue, inRoot: root)
    var restored = [StoreInstance]()
    defer {
      for instance in restored {
        instance.listeners.notifyWholeStore(.restoredFromBackup)
      }
    }
    let didRestore = try Self.entering(openStore.map { [$0] } ?? []) { instances -> Bool in
      guard !directory.path.isEmpty,
        let destination = StorePaths.resolve(id: id.rawValue, root: root),
        Self.restore(snapshot, to: destination)
      else { return false }
      restored = instances
      return true
    }
    guard didRestore else {
      throw MMKVErrors.restoreFailed(id: id, directory: directory, backup: backup)
    }
    return true
  }

  /// Overwrites every store in `directory` that has a copy in `backup`, and tells the listeners
  /// of the open ones (`restoreAllFromDirectory`).
  ///
  /// - Returns: The number of stores overwritten.
  static func restoreAll(
    in directory: MMKVDirectory,
    from backup: MMKVDirectory
  ) throws(MMKVError) -> Int {
    let (root, backupRoot) = try Self.distinctRoots(directory, backup)
    let sources = try Self.relativePaths(in: backup).map { StorePaths(relativePath: $0, root: backupRoot) }
    guard !sources.isEmpty else { return 0 }
    // Include hashed stores in the preflight before overwriting any destination.
    for source in sources {
      guard source.isUnambiguous, StoreSnapshot(paths: source) != nil else {
        throw MMKVErrors.backupInvalid(id: .init(rawValue: source.relativePath), backup: backup)
      }
    }
    var restored = [StoreInstance]()
    defer {
      for instance in restored {
        instance.listeners.notifyWholeStore(.restoredFromBackup)
      }
    }
    let count = try Self.entering(Self.openStores(inRoot: root)) { instances in
      guard !directory.path.isEmpty, !backup.path.isEmpty else { return 0 }
      return sources.count { source in
        guard let destination = source.destination(in: root),
          let snapshot = StoreSnapshot(paths: source),
          Self.restore(snapshot, to: destination)
        else { return false }
        if let instance = instances.first(where: { $0.path == destination.data }) {
          restored.append(instance)
        }
        return true
      }
    }
    guard count >= sources.count else {
      throw MMKVErrors.storesNotRestored(
        count: sources.count - count,
        directory: directory,
        backup: backup
      )
    }
    return count
  }

  private static func restore(_ snapshot: StoreSnapshot, to destination: StorePaths) -> Bool {
    guard makeDirectories(destination.directory) else { return false }
    return StoreRegistry.withInstance(atDataPath: destination.data) { instance in
      instance.withState { $0.restore(snapshot) }
    } closed: {
      var state = StoreState(mapping: destination)
      return state.restore(snapshot)
    }
  }

  // MARK: - Support

  /// Normalizes `directory` and `backup`, throwing if they refer to the same directory.
  private static func distinctRoots(
    _ directory: MMKVDirectory,
    _ backup: MMKVDirectory
  ) throws(MMKVError) -> (String, String) {
    let root = StorePaths.normalizedRoot(directory.path)
    let backupRoot = StorePaths.normalizedRoot(backup.path)
    let isSame =
      root == backupRoot
      || FileIdentity(path: root).map { $0 == FileIdentity(path: backupRoot) } ?? false
    if isSame {
      throw MMKVErrors.backupIsStoreDirectory(directory)
    }
    return (root, backupRoot)
  }

  /// Runs `body`, which copies the files of `stores` under their locks, unless one of them is
  /// suspended or closed. None of them is closed until `body` returns.
  ///
  /// The registry's lock is not held meanwhile, because `body` waits for the locks of those
  /// stores, and a thread that holds one of them may be opening another store.
  private static func entering<R>(
    _ stores: [StoreInstance],
    _ body: ([StoreInstance]) -> R
  ) throws(MMKVError) -> R {
    var entered = [StoreGate]()
    defer {
      for gate in entered {
        gate.leaveScope()
      }
    }
    for instance in stores {
      guard instance.gate.enterScope() else { throw MMKVErrors.unavailable(instance) }
      entered.append(instance.gate)
    }
    return body(stores)
  }

}

extension StoreState {
  /// Map an existing path without registering an instance or decoding encrypted records.
  fileprivate init(mapping paths: StorePaths) {
    let configuration = StoreConfiguration(
      id: paths.relativePath, rootDirectory: paths.root, isMultiProcess: true
    )
    self.init(configuration, paths: paths)
  }
}

// MARK: - Open stores

extension StoreInstance {
  /// Copies this store's files to `destination` and the metadata file beside it, with the store
  /// flushed and its shared file lock held.
  fileprivate func backUp(to destination: StorePaths) -> Bool {
    self.withState { state in
      guard state.lockProcess(.shared) else { return false }
      defer { state.unlockProcess(.shared) }
      if !state.needLoadFromFile && !state.sync() { return false }
      return copyStoreFiles(state.paths, to: destination)
    }
  }
}

/// The bytes and metadata of one validated backup. The checksum covers the stored bytes,
/// so this works for encrypted stores without knowing their key.
struct StoreSnapshot {
  let data: [UInt8]
  let metadata: MetaInfo

  init?(paths: StorePaths) {
    guard let meta = readWholeFile(atPath: paths.meta), meta.count >= MetaInfo.size,
      let data = readWholeFile(atPath: paths.data), data.count >= fixed32Size
    else { return nil }
    let metaInfo = meta.withUnsafeBytes { MetaInfo(reading: $0.baseAddress!) }
    let valid = data.withUnsafeBytes { data in
      let actualSize =
        metaInfo.version >= MetaInfo.Version.actualSize
        ? Int(metaInfo.actualSize)
        : Int(UInt32(littleEndian: data.loadUnaligned(as: UInt32.self)))
      guard actualSize <= data.count - fixed32Size else { return false }
      let contents = UnsafeRawBufferPointer(rebasing: data[fixed32Size..<fixed32Size + actualSize])
      return CRC32.checksum(0, contents) == metaInfo.crcDigest
    }
    guard valid else { return nil }
    self.data = data
    self.metadata = metaInfo
  }
}

extension StoreState {
  /// Keep both mapped files in place. A peer holding the original metadata descriptor
  /// must observe a new sequence even if the backup came from that same sequence.
  mutating func restore(_ snapshot: StoreSnapshot) -> Bool {
    guard !self.isReadOnly, self.lockProcess(.exclusive) else { return false }
    defer { self.unlockProcess(.exclusive) }
    self.invalidateLoad()
    defer { self.invalidateLoad() }
    guard self.prepareFilesForLoad() else { return false }
    // Prefer a valid confirmed prefix if the last append was interrupted. A damaged
    // destination can still be replaced by an intact backup.
    var valid = false
    var needsRewrite = false
    self.checkDataValid(&valid, &needsRewrite)
    self.actualSize = min(self.actualSize, self.file.size - fixed32Size)
    guard let journal = self.beginRewriteJournal() else { return false }
    if self.file.size < snapshot.data.count {
      guard self.file.truncate(to: snapshot.data.count) else { return false }
    }
    guard let data = self.file.memory, let meta = self.metaFile.memory else { return false }
    snapshot.data.withUnsafeBytes {
      data.copyMemory(from: $0.baseAddress!, byteCount: $0.count)
    }
    guard self.file.syncToDrive() else { return false }
    var replacement = snapshot.metadata
    replacement.sequence = journal.original.sequence
    replacement.write(to: meta)
    self.metaInfo = replacement
    return self.finishRewrite(journal)
  }
}

// MARK: - Copying files

/// Copies a store's two files to `destination` and the metadata file beside it.
private func copyStoreFiles(_ source: StorePaths, to destination: StorePaths) -> Bool {
  _ = unlink(destination.journal)
  return copyFile(atPath: source.data, to: destination.data)
    && copyFile(atPath: source.meta, to: destination.meta)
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
  let didCopy = copyContents(ofFileAtPath: source, to: descriptor)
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
private func copyContents(ofFileAtPath source: String, to descriptor: Int32) -> Bool {
  guard descriptor >= 0 else { return false }
  let sourceDescriptor = open(source, O_RDONLY | O_CLOEXEC)
  guard sourceDescriptor >= 0 else { return false }
  defer { close(sourceDescriptor) }
  guard lseek(descriptor, 0, SEEK_SET) >= 0 else { return false }
  return withUnsafeTemporaryAllocation(byteCount: 64 * 1_024, alignment: 16) { buffer in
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
    }
  }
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
