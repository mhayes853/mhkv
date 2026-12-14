#if canImport(Darwin)
  import Darwin
#elseif canImport(Android)
  import Android
#elseif canImport(Glibc)
  import Glibc
#elseif canImport(Musl)
  import Musl
#endif

/// Opens stores, handing back the instance already open for the same files, as MMKV's
/// `getMMKVWithID` does. An instance stays open until it is closed.
enum StoreRegistry {
  private static let lock = ThreadLock()
  nonisolated(unsafe) private static var instances = [String: StoreInstance]()

  enum OpenError: Error {
    /// The identifier or the directory is empty.
    case invalidConfiguration
    /// The store's data is intact but cannot be decoded with the configuration's encryption key,
    /// or without one.
    case wrongEncryptionKey
  }

  /// Opens the store described by `configuration`.
  ///
  /// A store opened with an encryption key is loaded straight away, and is not kept open if its
  /// data cannot be decoded with that key, so that it can be opened again with the right one. A
  /// store opened without a key is loaded when it is first used, as MMKV's are.
  static func open(_ configuration: StoreConfiguration) throws(OpenError) -> StoreInstance {
    guard !configuration.id.isEmpty, !configuration.rootDirectory.isEmpty else {
      throw .invalidConfiguration
    }
    let root = StorePaths.normalizedRoot(configuration.rootDirectory)
    if !configuration.isReadOnly {
      makeDirectories(root)
    }
    return try Self.lock.withLock { () throws(OpenError) in
      let key = StorePaths.instanceKey(id: configuration.id, root: root)
      if let instance = Self.instances[key] {
        if instance.hasUndecodableData {
          throw .wrongEncryptionKey
        }
        return instance
      }
      if !configuration.isReadOnly {
        let special = "\(root)/\(StorePaths.specialCharacterDirectoryName)"
        if access(special, F_OK) != 0 {
          makeDirectories(special)
        }
      }
      let id = configuration.id
      var configuration = configuration
      #if os(Android)
        // An older MMKV on Android named a store's files after a hash of their path. They are
        // renamed when possible, and used under the old name when not.
        if StoreStorage.tryMigrateLegacyFiles(id: configuration.id, root: root)
          == .oldToNewMigrateFail
        {
          configuration.id = StoreStorage.legacyID(id: configuration.id, root: root)
        }
      #endif
      Log.info("prepare to load \(configuration.id) (id \(key)) from rootPath \(root)")
      let instance = StoreInstance(configuration, root: root, id: id)
      if configuration.encryptionKey?.isEmpty == false,
        instance.loadAndCheckForWrongEncryptionKey()
      {
        throw .wrongEncryptionKey
      }
      Self.instances[key] = instance
      return instance
    }
  }
}

extension StoreRegistry {
  /// Runs `body` holding the lock that guards the registry (`g_instanceLock`).
  static func withLock<R, E: Error>(_ body: () throws(E) -> R) throws(E) -> R {
    try Self.lock.withLock(body)
  }

  /// Forgets `instance`, so that the next open of its files makes a new one, and unmaps and
  /// closes its files (`close`). The caller must make sure that nothing else is using the
  /// instance, or will.
  static func close(_ instance: StoreInstance) {
    Self.lock.withLock {
      if let key = Self.instances.first(where: { $0.value === instance })?.key {
        Self.instances[key] = nil
      }
    }
    instance.releaseFiles()
  }

  /// Runs `open` with the open instance whose data file is at `dataPath`, however that path is
  /// spelled, or `closed` if no instance has the file open.
  ///
  /// `closed` runs with the registry locked, so that no instance is made over the file meanwhile.
  /// `open` runs without it, because it waits for the instance's lock, and a thread that holds
  /// that lock may be opening another store.
  static func withInstance<R>(
    atDataPath dataPath: String,
    open: (StoreInstance) -> R,
    closed: () -> R
  ) -> R {
    Self.lock.lock()
    guard let instance = Self.instance(atAnyOfDataPaths: [dataPath]) else {
      defer { Self.lock.unlock() }
      return closed()
    }
    Self.lock.unlock()
    return open(instance)
  }

  /// The open instance that has one of `dataPaths` as its data file, however that file's path
  /// is spelled.
  static func instance(atAnyOfDataPaths dataPaths: [String]) -> StoreInstance? {
    func files(_ dataPath: String) -> [FileIdentity] {
      [dataPath, StorePaths.metaPath(dataPath: dataPath)].compactMap(FileIdentity.init(path:))
    }
    return Self.lock.withLock {
      let targets = Set(dataPaths.flatMap(files))
      return Self.instances.values.first {
        dataPaths.contains($0.path) || files($0.path).contains(where: targets.contains)
      }
    }
  }

  /// Every open instance whose data file is in one of `directories`, however their paths are
  /// spelled.
  static func instances(inAnyOfDirectories directories: [String]) -> [StoreInstance] {
    Self.lock.withLock {
      let identities = Set(directories.compactMap(FileIdentity.init(path:)))
      return Self.instances.values.filter { instance in
        let path = instance.path
        let directory = String(path[..<(path.lastIndex(of: "/") ?? path.startIndex)])
        return directories.contains(directory)
          || FileIdentity(path: directory).map(identities.contains) ?? false
      }
    }
  }
}

/// Creates a directory and any missing parents, as MMKV's `mkPath` does.
@discardableResult
func makeDirectories(_ path: String) -> Bool {
  var current = ""
  let components = path.split(separator: "/", omittingEmptySubsequences: false)
  for (index, component) in components.enumerated() {
    current += (index == 0 ? "" : "/") + component
    guard !current.isEmpty else { continue }
    var status = stat()
    if stat(current, &status) != 0 {
      if errno != ENOENT || mkdir(current, 0o777) != 0 {
        if index == components.count - 1 {
          return false
        }
      }
    } else if (status.st_mode & S_IFMT) != S_IFDIR {
      return false
    }
  }
  return true
}
