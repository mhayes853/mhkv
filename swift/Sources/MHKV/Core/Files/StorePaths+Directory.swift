extension StorePaths {
  /// A directory contains ordinary filenames and a second directory of opaque hashes.
  static func list(in directory: MMKVDirectory) throws(MMKVError) -> [Self] {
    guard !directory.path.isEmpty else { return [] }
    let root = Self.normalizedRoot(directory.path)
    guard let names = Self.storeNames(in: root),
      let hashes = Self.storeNames(in: Self.hashedDirectory(in: root))
    else { throw MMKVErrors.directoryUnreadable(directory) }
    return names.map { Self(relativePath: $0, root: root) }
      + hashes.map { Self(relativePath: "\(Self.specialCharacterDirectoryName)/\($0)", root: root) }
  }

  /// The names in `directory` that are a regular file with a regular `.crc` file beside them,
  /// or `nil` if the directory exists but cannot be read.
  private static func storeNames(in directory: String) -> [String]? {
    guard let names = fileNames(inDirectoryAtPath: directory) else { return nil }
    let regular = Set(names.filter { isRegularFile(atPath: "\(directory)/\($0)") })
    return names.filter {
      regular.contains($0) && regular.contains(StorePaths.metaPath(dataPath: $0))
    }
  }

  /// Match a bulk copy to existing legacy filenames without decoding a hash or keeping
  /// a permanent mapping. Scan the destination once, only when there are hashed sources.
  struct CopyDestination {
    private let root: String
    private var legacyIDs = [String: String]()

    init(root: String, sources: [StorePaths]) throws(MMKVError) {
      self.root = root
      guard sources.contains(where: { $0.isHashed }) else { return }
      guard let names = StorePaths.storeNames(in: root) else {
        throw MMKVErrors.directoryUnreadable(MMKVDirectory(path: root))
      }
      for name in names where StorePaths.reservedSuffix(name) != nil {
        self.legacyIDs[StorePaths.relativeDataPath(id: name).path] = name
      }
    }

    func paths(for source: StorePaths) -> StorePaths? {
      if !source.isHashed {
        return StorePaths.resolve(id: source.relativePath, root: self.root)
      }
      if let legacyID = self.legacyIDs[source.relativePath] {
        return StorePaths.resolve(id: legacyID, root: self.root)
      }
      let paths = StorePaths(relativePath: source.relativePath, root: self.root)
      return paths.isUnambiguous ? paths : nil
    }
  }
}
