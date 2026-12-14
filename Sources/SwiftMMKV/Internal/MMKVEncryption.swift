extension MMKVConfiguration.Encryption {
  /// The raw key bytes.
  var key: [UInt8] {
    switch self {
    case .aes128(let key), .aes256(let key): key
    }
  }

  /// Whether this is AES-256 rather than AES-128.
  var isAES256: Bool {
    if case .aes256 = self { true } else { false }
  }

  /// Whether the key has a length its cipher accepts. MMKV pads a shorter key with zeros.
  var isValid: Bool {
    switch self {
    case .aes128(let key): (1...16).contains(key.count)
    case .aes256(let key): (1...32).contains(key.count)
    }
  }
}
