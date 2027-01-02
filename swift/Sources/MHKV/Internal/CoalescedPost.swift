#if !os(WASI)
  #if canImport(Darwin)
    import Dispatch
  #endif

  /// Tells other processes of local writes, without doing so for each one of a burst.
  ///
  /// An isolated write posts at once, so that a short-lived process, such as an app extension, does
  /// not exit before its post goes out. The writes that follow within a millisecond share one post at
  /// the end of it.
  final class CoalescedPost: Sendable {
    private static let windowNanos: UInt64 = 1_000_000  // 1 ms

    private struct State: Sendable {
      var lastPostNanos: UInt64 = 0
      var trailingScheduled = false
      var isClosed = false
    }

    private let state = Lock(State())
    private let deliver: @Sendable () -> Void

    init(_ deliver: @escaping @Sendable () -> Void) {
      self.deliver = deliver
    }

    func post() {
      let now = MonotonicInstant.now().nanoseconds
      enum Action {
        case postNow
        case scheduleTrailing(delayNanos: UInt64, deadline: MonotonicInstant)
        case none
      }
      let action: Action = self.state.withLock { state in
        guard !state.isClosed else { return .none }
        let elapsed = now >= state.lastPostNanos ? now - state.lastPostNanos : Self.windowNanos
        if state.lastPostNanos == 0 || elapsed >= Self.windowNanos {
          state.lastPostNanos = now
          state.trailingScheduled = false
          return .postNow
        }
        guard !state.trailingScheduled else { return .none }
        state.trailingScheduled = true
        return .scheduleTrailing(
          delayNanos: Self.windowNanos - elapsed,
          deadline: MonotonicInstant(nanoseconds: state.lastPostNanos &+ Self.windowNanos)
        )
      }
      switch action {
      case .postNow:
        self.deliver()
      case .scheduleTrailing(let delayNanos, let deadline):
        self.scheduleTrailing(delayNanos: delayNanos, deadline: deadline)
      case .none:
        break
      }
    }

    func flush(closing: Bool = false) {
      let shouldPost = self.state.withLock { state in
        if closing { state.isClosed = true }
        guard state.trailingScheduled else { return false }
        state.trailingScheduled = false
        if !closing {
          state.lastPostNanos = MonotonicInstant.now().nanoseconds
        }
        return true
      }
      if shouldPost {
        self.deliver()
      }
    }

    #if canImport(Darwin)
      private static let queue = DispatchQueue(
        label: "mhkv.external-changes.posts",
        qos: .utility
      )

      private func scheduleTrailing(delayNanos: UInt64, deadline _: MonotonicInstant) {
        Self.queue.asyncAfter(deadline: .now() + .nanoseconds(Int(delayNanos))) { [weak self] in
          self?.flush()
        }
      }
    #else
      private func scheduleTrailing(delayNanos _: UInt64, deadline: MonotonicInstant) {
        StoreScheduler.externalChanges.schedule(at: deadline) { [weak self] in
          self?.flush()
        }
      }
    #endif
  }
#endif
