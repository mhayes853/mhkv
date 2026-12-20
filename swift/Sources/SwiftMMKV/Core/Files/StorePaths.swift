import CSwiftMMKVCrypto

#if canImport(Darwin)
  import Darwin
#elseif canImport(Android)
  import Android
#elseif canImport(Glibc)
  import Glibc
#elseif canImport(Musl)
  import Musl
#endif

/// Where MMKV keeps a store's files, from `encodeFilePath`, `mappedKVPathWithID`,
/// `crcPathWithPath`, `mmapedKVKey`, and `NameSpace` in MMKV.cpp.
enum StorePaths {
  /// The directory, inside the root, for stores whose identifiers contain special characters.
  static let specialCharacterDirectoryName = "specialCharacter"

  /// The characters that send a store to the special character directory under the MD5 of its
  /// identifier. MMKV tests each byte with `strchr`, which also matches a NUL byte.
  private static let specialCharacters = Set("\\/:*?\"<>|".utf8).union([0])

  private static func reservedSuffix(_ name: String) -> String? {
    let lower = name.lowercased()
    if lower.hasSuffix(".crc") { return ".crc" }
    if lower.hasSuffix(".journal") { return ".journal" }
    return nil
  }

  /// New identifiers that could name another store's metadata or journal use the existing
  /// hashed layout, even on a case-sensitive volume. Preserve an older plain name only
  /// when it has its own metadata. The sidecar alone belongs to the other store.
  static func relativeDataPath(id: String, root: String? = nil) -> (path: String, isSpecial: Bool) {
    if !id.utf8.contains(where: Self.specialCharacters.contains) {
      if Self.reservedSuffix(id) == nil { return (id, false) }
      if let root {
        // A lookup failure must not silently open an empty hashed store over a legacy ID.
        if access("\(root)/\(id).crc", F_OK) == 0 || (errno != ENOENT && errno != ENAMETOOLONG) {
          return (id, false)
        }
      }
    }
    return ("\(Self.specialCharacterDirectoryName)/\(Self.md5Hex(id))", true)
  }

  /// A legacy store named e.g. notes.crc has its own notes.crc.crc. Refuse to mutate
  /// either store when the same file could serve two purposes. Never guess on I/O errors.
  static func canUseDataPath(_ path: String) -> Bool {
    func missing(_ path: String) -> Bool {
      access(path, F_OK) != 0 && (errno == ENOENT || errno == ENAMETOOLONG)
    }
    guard missing(path + ".crc.crc"), missing(path + ".journal.crc") else { return false }
    guard let suffix = Self.reservedSuffix(path) else { return true }
    let parent = String(path.dropLast(suffix.count))
    return access(path, F_OK) == 0 && access(path + ".crc", F_OK) == 0
      && missing(parent) && missing(parent + (suffix == ".crc" ? ".journal" : ".crc"))
  }

  /// The path of a store's data file. `root` must already be normalized by ``normalizedRoot(_:)``.
  static func dataPath(id: String, root: String) -> String {
    "\(root)/\(Self.relativeDataPath(id: id, root: root).path)"
  }

  /// The path of a store's metadata file.
  static func metaPath(dataPath: String) -> String {
    dataPath + ".crc"
  }

  /// The path of the journal the library keeps while it rewrites a store's data file.
  static func journalPath(dataPath: String) -> String {
    dataPath + ".journal"
  }

  /// The key MMKV registers an instance under, so that every open of the same files in a process
  /// shares one instance.
  static func instanceKey(id: String, root: String) -> String {
    Self.md5Hex("\(root)/\(id)")
  }

  /// The lowercase hexadecimal MD5 digest of a string's UTF-8 bytes.
  static func md5Hex(_ string: String) -> String {
    var digest = [UInt8](repeating: 0, count: 16)
    var string = string
    string.withUTF8 { swiftmmkv_md5_digest($0.baseAddress, $0.count, &digest) }
    let digits = Array("0123456789abcdef".utf8)
    var hex = [UInt8]()
    hex.reserveCapacity(32)
    for byte in digest {
      hex.append(digits[Int(byte >> 4)])
      hex.append(digits[Int(byte & 0xf)])
    }
    return String(decoding: hex, as: UTF8.self)
  }

  /// A root directory as MMKV's `NameSpace` records it: absolute, with symbolic links in the part
  /// that exists resolved (`std::filesystem::weakly_canonical`), and without a trailing slash.
  static func normalizedRoot(_ root: String) -> String {
    Self.weaklyCanonical(Self.absolute(root))
  }

  private static func absolute(_ path: String) -> String {
    if path.hasPrefix("/") {
      return path
    }
    guard let buffer = getcwd(nil, 0) else { return path }
    defer { free(buffer) }
    let cwd = String(cString: buffer)
    return cwd.hasSuffix("/") ? cwd + path : cwd + "/" + path
  }

  /// `weakly_canonical`: the longest prefix that exists made canonical, the rest appended, and the
  /// whole normalized lexically. A trailing slash is dropped, which ``normalizedRoot(_:)`` does
  /// anyway.
  private static func weaklyCanonical(_ path: String) -> String {
    let components = path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
    var existing = components.count
    var canonical: String?
    while existing >= 0 {
      let prefix = "/" + components.prefix(existing).joined(separator: "/")
      if let resolved = Self.realPath(prefix) {
        canonical = resolved
        break
      }
      existing -= 1
    }
    var result = (canonical ?? "/").split(separator: "/").map(String.init)
    for component in components.dropFirst(max(existing, 0)) {
      switch component {
      case ".": continue
      case "..": if !result.isEmpty { result.removeLast() }
      default: result.append(component)
      }
    }
    return "/" + result.joined(separator: "/")
  }

  private static func realPath(_ path: String) -> String? {
    guard let resolved = realpath(path, nil) else { return nil }
    defer { free(resolved) }
    return String(cString: resolved)
  }
}
