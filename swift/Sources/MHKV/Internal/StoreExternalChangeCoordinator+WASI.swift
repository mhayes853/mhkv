#if os(WASI)
  /// Stands in for the coordinator of a multi-process store. WASI has no file locks and so no such
  /// stores, and this has no values.
  enum StoreExternalChangeCoordinator: Sendable {
    init?(storeID: String, paths: StorePaths, configuration: MMKVConfiguration.ExternalChanges) {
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
