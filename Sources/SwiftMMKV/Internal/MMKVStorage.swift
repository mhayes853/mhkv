/// The files of the stores in one directory, and what this package does with them without
/// opening a store.
///
/// A store is two files: a data file named after the store's identifier, and a file of the same
/// name ending in `.crc`.
struct MMKVStorage: Sendable, Hashable {
  var path: String
}

// MARK: - File names

extension MMKVStorage {
  /// The directory inside a store directory that holds the stores whose identifiers cannot be
  /// file names.
  private static let hashedDirectoryName = "specialCharacter"
  private static let crcSuffix = ".crc"
  private static let journalSuffix = ".journal"

  /// The path the data file of the store with this identifier has relative to its directory.
  ///
  /// An identifier that cannot be a file name is replaced by its MD5 hash and moved into a
  /// subdirectory.
  static func relativePath(forID id: MMKVStore.ID) -> String {
    StorePaths.relativeDataPath(id: id.rawValue).path
  }

  /// The identifier of the store whose data file is at `relativePath`, or `nil` if the path
  /// holds a hash of it instead.
  static func id(forRelativePath relativePath: String) -> MMKVStore.ID? {
    relativePath.contains("/") ? nil : MMKVStore.ID(rawValue: relativePath)
  }

  /// The directory's path as an open store spells it: absolute and normalized.
  private var resolvedPath: String {
    StorePaths.normalizedRoot(self.path)
  }

  /// The paths the data file of the store with this identifier may have.
  private func dataPaths(forID id: MMKVStore.ID) -> [String] {
    let directory = self.resolvedPath
    var paths = ["\(directory)/\(Self.relativePath(forID: id))"]
    #if os(Android)
      // An older MMKV on Android named a store's files after a hash of their path. Opening
      // such a store moves it to its proper name when it can, and goes on using the old name
      // when it cannot.
      paths.append("\(directory)/\(StoreStorage.legacyID(id: id.rawValue, root: directory))")
    #endif
    return paths
  }
}

// MARK: - Open stores

extension MMKVStorage {
  /// The identifier the open store whose data file is at `relativePath` was opened with.
  func openID(forRelativePath relativePath: String) -> MMKVStore.ID? {
    let dataPath = "\(self.resolvedPath)/\(relativePath)"
    return StoreRegistry.instance(atAnyOfDataPaths: [dataPath]).map {
      MMKVStore.ID(rawValue: $0.id)
    }
  }

  /// The open store with this identifier in this directory.
  private func openStore(id: MMKVStore.ID) -> StoreInstance? {
    StoreRegistry.instance(atAnyOfDataPaths: self.dataPaths(forID: id))
  }

  /// Every open store whose files are in this directory.
  private var openStores: [StoreInstance] {
    StoreRegistry.instances(
      inAnyOfDirectories: [self.resolvedPath, "\(self.resolvedPath)/\(Self.hashedDirectoryName)"]
    )
  }
}

// MARK: - Stores

extension MMKVStorage {
  private var directory: MMKVDirectory {
    MMKVDirectory(path: self.path)
  }

  func contains(id: MMKVStore.ID) -> Bool {
    StoreStorage.exists(id: id.rawValue, rootDirectory: self.path)
  }

  /// The path of every store's data file, relative to the directory and in no particular order.
  func relativePaths() throws(MMKVError) -> [String] {
    let hashedDirectory = "\(self.path)/\(Self.hashedDirectoryName)"
    guard
      let names = fileNames(inDirectoryAtPath: self.path),
      let hashedNames = fileNames(inDirectoryAtPath: hashedDirectory)
    else {
      throw MMKVErrors.directoryUnreadable(self.directory)
    }
    let hashedPaths = Self.storeNames(among: hashedNames, inDirectoryAtPath: hashedDirectory)
      .map { "\(Self.hashedDirectoryName)/\($0)" }
    return Self.storeNames(among: names, inDirectoryAtPath: self.path) + hashedPaths
  }

  /// The names that are a regular file with a `.crc` file beside them.
  private static func storeNames(
    among names: [String],
    inDirectoryAtPath path: String
  ) -> [String] {
    let all = Set(names)
    return names.filter { name in
      all.contains(name + Self.crcSuffix)
        && isRegularFile(atPath: "\(path)/\(name)")
        && isRegularFile(atPath: "\(path)/\(name)\(Self.crcSuffix)")
    }
  }

  /// Removes the store with this identifier.
  ///
  /// - Returns: Whether the store had files to remove.
  func remove(id: MMKVStore.ID) throws(MMKVError) -> Bool {
    guard !id.rawValue.isEmpty, !self.path.isEmpty else { return false }
    // The registry's lock is held across the check and the removal, so that the store cannot
    // be opened in between.
    return try StoreRegistry.withLock { () throws(MMKVError) in
      let dataPaths = self.dataPaths(forID: id)
      if StoreRegistry.instance(atAnyOfDataPaths: dataPaths) != nil {
        throw MMKVErrors.storeIsOpen(id: id, directory: self.directory)
      }
      let didRemove = StoreStorage.remove(id: id.rawValue, rootDirectory: self.path)
      // The journal of a rewrite that a process stopped in the middle of.
      for dataPath in dataPaths {
        removeFile(atPath: dataPath + Self.journalSuffix)
      }
      return didRemove
    }
  }

  /// Removes the store whose data file is at `relativePath`, for a store whose identifier is
  /// not known.
  ///
  /// - Returns: Whether the store had files to remove.
  func remove(relativePath: String) throws(MMKVError) -> Bool {
    guard !self.path.isEmpty else { return false }
    return try StoreRegistry.withLock { () throws(MMKVError) in
      let dataPath = "\(self.resolvedPath)/\(relativePath)"
      let crcPath = dataPath + Self.crcSuffix
      if let open = StoreRegistry.instance(atAnyOfDataPaths: [dataPath]) {
        throw MMKVErrors.storeIsOpen(id: MMKVStore.ID(rawValue: open.id), directory: self.directory)
      }
      guard FileIdentity(path: dataPath) != nil || FileIdentity(path: crcPath) != nil else {
        return false
      }
      // Every opener of the store locks its `.crc` file to write, so holding that lock waits
      // for a write in progress.
      let didLock: Void? = withExclusiveFileLock(atPath: crcPath) {
        removeFile(atPath: dataPath)
        removeFile(atPath: crcPath)
      }
      if didLock == nil {
        removeFile(atPath: dataPath)
      }
      removeFile(atPath: dataPath + Self.journalSuffix)
      return true
    }
  }
}

// MARK: - File protection

extension MMKVStorage {
  /// Gives the files of the store with this identifier a data protection class: its two files,
  /// and the journal of a rewrite if one is there.
  ///
  /// The files are created and mapped before this is called, so a new file has the class it
  /// inherited until then. The class belongs to the file, so it holds for the mapping, and for
  /// as long as the file is rewritten in place.
  ///
  /// - Returns: The files that could not be given the class, and the error number of each.
  func setProtectionClass(
    _ protectionClass: Int32,
    forID id: MMKVStore.ID
  ) -> [(path: String, error: Int32)] {
    self.dataPaths(forID: id)
      .flatMap { [$0, $0 + Self.crcSuffix, $0 + Self.journalSuffix] }
      .filter { FileIdentity(path: $0) != nil }
      .compactMap { path in
        SwiftMMKV.setProtectionClass(protectionClass, ofFileAtPath: path).map { (path, $0) }
      }
  }
}

// MARK: - Backups

extension MMKVStorage {
  /// Whether the checksum recorded for the store with this identifier matches its data.
  func isValid(id: MMKVStore.ID) -> Bool {
    guard self.contains(id: id) else { return false }
    return StoreStorage.isValid(id: id.rawValue, rootDirectory: self.path)
  }

  /// Copies the store with this identifier into `backup`.
  ///
  /// - Returns: Whether there was a store to copy.
  func backUp(id: MMKVStore.ID, to backup: MMKVStorage) throws(MMKVError) -> Bool {
    try self.checkIsNot(backup)
    guard self.contains(id: id) else { return false }
    if backup.openStore(id: id) != nil {
      throw MMKVErrors.storeIsOpen(id: id, directory: backup.directory)
    }
    let didBackUp = try Self.entering(self.openStore(id: id).map { [$0] } ?? []) { _ in
      StoreStorage.backUp(id: id.rawValue, rootDirectory: self.path, to: backup.path)
    }
    guard didBackUp else {
      throw MMKVErrors.backupFailed(id: id, directory: self.directory, backup: backup.directory)
    }
    return true
  }

  /// Overwrites the store with this identifier with its copy in `backup`, and tells the
  /// listeners of an open store that it changed.
  ///
  /// - Returns: Whether `backup` held a store to copy.
  func restore(id: MMKVStore.ID, from backup: MMKVStorage) throws(MMKVError) -> Bool {
    try self.checkIsNot(backup)
    guard backup.contains(id: id) else { return false }
    guard backup.isValid(id: id) else {
      throw MMKVErrors.backupInvalid(id: id, backup: backup.directory)
    }
    let openStore = self.openStore(id: id)
    var restored = [StoreInstance]()
    defer {
      for instance in restored {
        instance.listeners.notifyWholeStore(.restoredFromBackup)
      }
    }
    let didRestore = try Self.entering(openStore.map { [$0] } ?? []) { instances in
      restored = instances
      return StoreStorage.restore(id: id.rawValue, rootDirectory: self.path, from: backup.path)
    }
    guard didRestore else {
      throw MMKVErrors.restoreFailed(id: id, directory: self.directory, backup: backup.directory)
    }
    return true
  }

  /// Copies every store into `backup`.
  ///
  /// - Returns: The number of stores copied.
  func backUpAll(to backup: MMKVStorage) throws(MMKVError) -> Int {
    try self.checkIsNot(backup)
    let openInBackup = backup.openStores.map { MMKVStore.ID(rawValue: $0.id) }.sorted()
    guard openInBackup.isEmpty else {
      throw MMKVErrors.storesAreOpen(ids: openInBackup, directory: backup.directory)
    }
    let storeCount = try self.relativePaths().count
    guard storeCount > 0 else { return 0 }
    let count = try Self.entering(self.openStores) { _ in
      StoreStorage.backUpAll(rootDirectory: self.path, to: backup.path)
    }
    guard count >= storeCount else {
      throw MMKVErrors.storesNotBackedUp(
        count: storeCount - count,
        directory: self.directory,
        backup: backup.directory
      )
    }
    return count
  }

  /// Overwrites every store that has a copy in `backup`, and tells the listeners of the open
  /// ones that they changed.
  ///
  /// - Returns: The number of stores copied.
  func restoreAll(from backup: MMKVStorage) throws(MMKVError) -> Int {
    try self.checkIsNot(backup)
    let relativePaths = try backup.relativePaths()
    guard !relativePaths.isEmpty else { return 0 }
    // A store whose identifier its files do not tell cannot be asked about.
    for id in relativePaths.compactMap(Self.id(forRelativePath:)) where !backup.isValid(id: id) {
      throw MMKVErrors.backupInvalid(id: id, backup: backup.directory)
    }
    var restored = [StoreInstance]()
    defer {
      for instance in restored {
        instance.listeners.notifyWholeStore(.restoredFromBackup)
      }
    }
    let count = try Self.entering(self.openStores) { instances in
      restored = instances
      return StoreStorage.restoreAll(rootDirectory: self.path, from: backup.path)
    }
    guard count >= relativePaths.count else {
      throw MMKVErrors.storesNotRestored(
        count: relativePaths.count - count,
        directory: self.directory,
        backup: backup.directory
      )
    }
    return count
  }

  /// Copying a directory onto itself would otherwise pass for a success.
  private func checkIsNot(_ backup: MMKVStorage) throws(MMKVError) {
    let (path, backupPath) = (self.resolvedPath, backup.resolvedPath)
    let isSame =
      path == backupPath
      || FileIdentity(path: path).map { $0 == FileIdentity(path: backupPath) } ?? false
    if isSame {
      throw MMKVErrors.backupIsStoreDirectory(self.directory)
    }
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
