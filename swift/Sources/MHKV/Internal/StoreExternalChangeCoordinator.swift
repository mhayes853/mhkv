#if !os(WASI)
  /// Coordinates automatic external-change detection (notifications and metadata polling)
  /// and outgoing cross-process write notifications for one open multi-process store.
  final class StoreExternalChangeCoordinator: Sendable {
    private struct State: Sendable {
      weak var instance: StoreInstance?
      var hasListeners = false
      var isSuspended = false
      var isPollingPaused = false
      var isClosed = false
      var pollSubscription: MMKVSubscription?
      var notificationSubscription: MMKVSubscription?

      var isActive: Bool {
        self.hasListeners && !self.isSuspended && !self.isClosed
      }

      var shouldPoll: Bool {
        self.isActive && !self.isPollingPaused
      }
    }

    /// How to tell other processes of a write, and to call something when they tell of theirs.
    private struct Notifier: Sendable {
      let post: CoalescedPost
      let subscribe: @Sendable (@escaping @Sendable () -> Void) -> MMKVSubscription?
    }

    private let pollInterval: Duration?
    private let notifier: Notifier?
    private let state = Lock(State())

    /// Whether this coordinator posts cross-process notifications when local writes occur.
    var postsNotifications: Bool {
      self.notifier != nil
    }

    init?(storeID: String, paths: StorePaths, configuration: MMKVConfiguration.ExternalChanges) {
      self.pollInterval = configuration.pollInterval
      switch configuration.notifications {
      case .none:
        guard configuration.pollInterval != nil else { return nil }
        self.notifier = nil
      case .system:
        // Other processes change the store's `.crc` file when they write.
        let system = CrossProcessNotifier(metaFilePath: paths.meta)
        self.notifier = Notifier(
          post: CoalescedPost { system.post() },
          subscribe: { system.subscribe($0) }
        )
      case .transport(let transport):
        let ours = ChangeMessage(storeID: storeID)
        self.notifier = Notifier(
          post: CoalescedPost { transport.send(ours.bytes) },
          subscribe: { onNotification in
            transport.receive? { message in
              if ours.mayDescribeSameStore(as: message) { onNotification() }
            }
          }
        )
      }
    }

    /// Attaches the store this watches, before the store is handed to anything else.
    func attach(to instance: StoreInstance) {
      self.state.withLock { $0.instance = instance }
    }

    /// Notifies other processes that this store's files changed.
    func postLocalChange() {
      self.notifier?.post.post()
    }

    /// Flushes any coalesced cross-process notification immediately.
    func flushPendingPost() {
      self.notifier?.post.flush()
    }

    /// Reconciles active watches with the store's current listener presence.
    func listenersChanged() {
      self.update { state in
        state.hasListeners = state.instance?.listeners.hasListeners ?? false
      }
    }

    func setSuspended(_ isSuspended: Bool) {
      self.update { $0.isSuspended = isSuspended }
    }

    func setPollingPaused(_ isPaused: Bool) {
      self.update { $0.isPollingPaused = isPaused }
    }

    /// Stops all watching and flushes any pending write notification before the store closes.
    func close() {
      self.update { $0.isClosed = true }
      self.notifier?.post.flush(closing: true)
    }

    /// Checks mapped metadata and reloads within one store-lock transaction if it changed, then
    /// delivers any noticed changes to listeners.
    func checkIfChanged(blocking: Bool) {
      guard let instance = self.state.withLock({ $0.instance }) else { return }
      if instance.checkContentChangedIfNeeded(blocking: blocking) {
        instance.listeners.deliverChanges()
      }
    }

    private func update(_ mutate: (inout State) -> Void) {
      self.state.withLock { mutate(&$0) }
      if let interval = self.pollInterval {
        self.reconcile(\.pollSubscription, shouldRun: \.shouldPoll) {
          let nanos = interval.clampedNanoseconds(
            minimum: MMKVConfiguration.ExternalChanges.minimumPollInterval
          )
          return StoreScheduler.externalChanges.add(intervalNanos: nanos) { [weak self] in
            self?.checkIfChanged(blocking: false)
          }
        }
      }
      if let notifier = self.notifier {
        self.reconcile(\.notificationSubscription, shouldRun: \.isActive) {
          notifier.subscribe { [weak self] in
            self?.checkIfChanged(blocking: true)
          }
        }
      }
    }

    /// Starts or cancels the subscription at `slot` so its presence matches `shouldRun`, running
    /// side effects outside the lock.
    private func reconcile(
      _ slot: WritableKeyPath<State, MMKVSubscription?>,
      shouldRun: KeyPath<State, Bool>,
      start: () -> MMKVSubscription?
    ) {
      enum Action {
        case none, start
        case stop(MMKVSubscription)
      }
      let action: Action = self.state.withLock { state in
        if state[keyPath: shouldRun] {
          return state[keyPath: slot] == nil ? .start : .none
        }
        guard let existing = state[keyPath: slot] else { return .none }
        state[keyPath: slot] = nil
        return .stop(existing)
      }
      switch action {
      case .none:
        break
      case .stop(let existing):
        existing.cancel()
      case .start:
        guard let subscription = start() else { return }
        let keep = self.state.withLock { state -> Bool in
          guard state[keyPath: shouldRun], state[keyPath: slot] == nil else { return false }
          state[keyPath: slot] = subscription
          return true
        }
        if !keep {
          subscription.cancel()
        }
      }
    }
  }
#endif
