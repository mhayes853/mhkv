// MARK: - Keys Under A Prefix

extension MMKVStore {
  /// `prefix`, if it has a value, and every key under it, which is every key that
  /// ``removeValues(underKey:separator:)`` would remove.
  ///
  /// ```swift
  /// store.keys(underKey: "settings")  // ["settings.theme", "settings.sync.isEnabled"]
  /// ```
  ///
  /// A key is under `prefix` when it starts with `prefix` and `separator`. An empty `prefix`
  /// has every key under it. The keys are whole keys, with the prefix, so each can be handed
  /// back to the store. They are in no particular order. This reads every key in the store.
  ///
  /// - Parameters:
  ///   - prefix: The start of the keys to return.
  ///   - separator: What joins a prefix and the rest of a key.
  public func keys(underKey prefix: String, separator: String = ".") -> [String] {
    let names = KeyNames(separator: separator)
    return self.keys.filter { names.isAtOrUnder($0, prefix) }
  }
}

// MARK: - Removal

extension MMKVStore {
  /// Removes `prefix` and every key under it, which is every key that
  /// ``encode(_:intoKeysUnder:removingOtherKeys:expiry:options:)`` could have written for
  /// that prefix.
  ///
  /// ```swift
  /// store.removeValues(underKey: "settings")  // settings, settings.theme, settings.sync.isEnabled
  /// ```
  ///
  /// A key is under `prefix` when it starts with `prefix` and `separator`. An empty `prefix`
  /// has every key under it. This reads every key in the store.
  ///
  /// - Parameters:
  ///   - prefix: The start of the keys to remove.
  ///   - separator: What joins a prefix and the rest of a key.
  public func removeValues(underKey prefix: String, separator: String = ".") {
    self.removeValues(underKeys: CollectionOfOne(prefix), separator: separator)
  }

  /// Removes each of `prefixes` and every key under one of them. See
  /// ``removeValues(underKey:separator:)``.
  ///
  /// The store's keys are read once, however many prefixes there are.
  ///
  /// - Parameters:
  ///   - prefixes: The starts of the keys to remove.
  ///   - separator: What joins a prefix and the rest of a key.
  public func removeValues(underKeys prefixes: some Sequence<String>, separator: String = ".") {
    let names = KeyNames(separator: separator)
    let prefixes = Array(prefixes)
    guard !prefixes.isEmpty else { return }
    self.removeAll(keepingCapacity: true) { key in
      prefixes.contains { names.isAtOrUnder(key, $0) }
    }
  }
}
