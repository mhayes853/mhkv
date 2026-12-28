#if hasFeature(Embedded)
  /// Stands in for the coordinator of a multi-process store. The library supports Embedded Swift
  /// only on WASI, which has no file locks and so no such stores. This has no values.
  enum StoreExternalChangeCoordinator: Sendable {
    init?(metaFilePath: String, configuration: MMKVConfiguration.ExternalChanges) {
      return nil
    }

    var postsNotifications: Bool {
      switch self {}
    }

    func attach(to instance: StoreInstance) {}
    func postLocalChange() {}
    func flushPendingPost() {}
    func listenersChanged() {}
    func setSuspended(_ isSuspended: Bool) {}
    func setPollingPaused(_ isPaused: Bool) {}
    func close() {}
    func checkIfChanged(blocking: Bool) {}
  }
#endif
