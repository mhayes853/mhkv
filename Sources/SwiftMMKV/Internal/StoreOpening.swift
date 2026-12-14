extension StoreInstance {
  /// Opens the instance described by `configuration`, creating its files if they do not exist,
  /// or hands back the one already open over those files.
  static func open(_ configuration: MMKVConfiguration) throws(MMKVError) -> StoreInstance {
    if let encryption = configuration.encryption, !encryption.isValid {
      throw MMKVErrors.invalidEncryptionKey
    }
    LogSink.prepare()
    let instance: StoreInstance
    do throws(StoreRegistry.OpenError) {
      instance = try StoreRegistry.open(StoreConfiguration(configuration))
    } catch {
      switch error {
      case .wrongEncryptionKey:
        throw MMKVErrors.wrongEncryptionKey(
          id: configuration.id,
          directory: configuration.directory
        )
      case .invalidConfiguration:
        throw MMKVErrors.openFailed(id: configuration.id, directory: configuration.directory)
      }
    }
    if !configuration.isReadOnly, let protectionClass = configuration.fileProtection.cValue {
      let failures = MMKVStorage(path: configuration.directory.path)
        .setProtectionClass(protectionClass, forID: configuration.id)
      for (path, error) in failures {
        LogSink.log(.warning, "failed to set the file protection of [\(path)], errno \(error)")
      }
    }
    return instance
  }
}

extension StoreConfiguration {
  fileprivate init(_ configuration: MMKVConfiguration) {
    self.init(
      id: configuration.id.rawValue,
      rootDirectory: configuration.directory.path,
      isMultiProcess: configuration.mode == .multiProcess,
      isReadOnly: configuration.isReadOnly,
      expectedCapacity: max(configuration.expectedCapacity, 0),
      recoverOnError: configuration.recovery == .recover,
      compareBeforeSet: configuration.compareBeforeSet,
      itemSizeLimit: UInt32(clamping: configuration.itemSizeLimit ?? 0),
      encryptionKey: configuration.encryption?.key,
      isAES256: configuration.encryption?.isAES256 ?? false,
      externalChanges: configuration.externalChanges
    )
  }
}

extension MMKVConfiguration.FileProtection {
  /// The number Darwin gives the class, or `nil` to leave a file's class alone.
  fileprivate var cValue: Int32? {
    switch self {
    case .completeUntilFirstUserAuthentication: 3
    case .none: 4
    case .unchanged: nil
    }
  }
}
