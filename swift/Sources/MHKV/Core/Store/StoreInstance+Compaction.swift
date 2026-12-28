/// Owned by the store lock. Dropping the subscription cancels further checks.
struct PendingCompaction {
  let subscription: MMKVSubscription
  var earliest: MonotonicInstant
}

// The checks run on a background thread, which there is none of in Embedded Swift.
#if !hasFeature(Embedded)
  extension StoreInstance {
    /// Only start checking after an append has filled at least 80% of the file. Subsequent
    /// activity, including reads, moves the deadline without registering another timer.
    func recordActivity(in state: inout StoreState, intervalNanos: UInt64) {
      defer { state.didAppend = false }
      guard state.didAppend || state.pendingCompaction != nil else { return }
      guard state.isCompactionCandidate else {
        state.pendingCompaction = nil
        return
      }
      let deadline = MonotonicInstant.now().advanced(byNanoseconds: intervalNanos)
      if state.pendingCompaction != nil {
        state.pendingCompaction?.earliest = deadline
        return
      }
      let subscription = StoreScheduler.compactions.add(intervalNanos: intervalNanos) {
        [weak self] in
        self?.compactIfIdle()
      }
      state.pendingCompaction = PendingCompaction(subscription: subscription, earliest: deadline)
    }

    /// Never queue behind a foreground operation. A busy store gets another opportunity on
    /// the next tick. Once the rewrite starts, the gate keeps the files open until it finishes.
    func compactIfIdle() {
      guard let pass = self.gate.enter() else { return }
      defer { self.gate.leave(pass) }
      _ = self.state.tryWithLock { state in
        guard let pending = state.pendingCompaction, pending.earliest <= .now() else { return }
        state.pendingCompaction = nil
        guard state.isCompactionCandidate else { return }
        // Only rewrite if at least a quarter of the file can be reclaimed. Keep capacity
        // for the next burst and use the same journal ordering as a foreground rewrite.
        let prepared = state.prepareEncode()
        guard state.canReclaimQuarterOfFile(with: prepared) else { return }
        if !state.doFullWriteBack(prepared) {
          Log.warning("[\(self.id)] idle compaction failed")
        }
      }
    }
  }
#endif

extension StoreState {
  func canReclaimQuarterOfFile(with prepared: PreparedData) -> Bool {
    self.actualSize - prepared.totalSize >= self.file.size / 4
  }

  fileprivate var isCompactionCandidate: Bool {
    !self.needLoadFromFile && !self.hasFullWriteback && !self.hasUndecodableData
      && self.isFileValid && self.indexCount > 0
      && self.actualSize + fixed32Size >= self.file.size - self.file.size / 5
  }
}
