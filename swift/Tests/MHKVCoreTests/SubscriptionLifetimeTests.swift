import Testing

@testable import MHKV

// A subscription holds on to a store's `StoreListeners`, and a pending compaction to the store
// itself. Neither must keep a store that is closed.
@Suite struct SubscriptionLifetimeTests {
  @Test func `A Subscription Does Not Keep A Closed Store`() throws {
    weak var instance: StoreInstance?
    let subscription: MMKVSubscription
    do {
      let configuration = MMKVConfiguration.temporary()
      let store = try MMKVStore(configuration)
      instance = try StoreRegistry.open(configuration)
      subscription = store.subscribe { _ in }
      store.close()
    }
    #expect(instance == nil)
    subscription.cancel()
  }

  @Test func `A Cancelled Subscription Keeps Neither Its Listener Nor The Listeners`() throws {
    weak var listeners: StoreListeners?
    weak var listener: Token?
    let subscription: MMKVSubscription
    do {
      let configuration = MMKVConfiguration.temporary()
      let store = try MMKVStore(configuration)
      let token = Token()
      listeners = try StoreRegistry.open(configuration).listeners
      listener = token
      subscription = store.subscribe { _ in withExtendedLifetime(token) {} }
      subscription.cancel()
      store.close()
    }
    #expect(listener == nil)
    #expect(listeners == nil)
    subscription.cancel()
  }

  @Test func `A Listener That Holds Its Own Subscription Is Dropped When The Store Closes`() throws
  {
    weak var instance: StoreInstance?
    weak var holder: SubscriptionHolder?
    do {
      let configuration = MMKVConfiguration.temporary()
      let store = try MMKVStore(configuration)
      let subscriptions = SubscriptionHolder()
      subscriptions.subscription.set(store.subscribe { _ in _ = subscriptions.subscription.get() })
      instance = try StoreRegistry.open(configuration)
      holder = subscriptions
      store.close()
    }
    #expect(instance == nil)
    #expect(holder == nil)
  }

  @Test func `A Pending Compaction Does Not Keep A Closed Store`() throws {
    weak var instance: StoreInstance?
    do {
      var configuration = MMKVConfiguration.temporary()
      configuration.compaction = .opportunistic(after: .seconds(3_600))
      let store = try MMKVStore(configuration)
      let opened = try StoreRegistry.open(configuration)
      let value = [UInt8](repeating: 1, count: pageSize / 6)
      while opened.state.withLock({ $0.pendingCompaction == nil }) {
        #expect(store.set(value, forKey: "key"))
      }
      instance = opened
      store.close()
    }
    #expect(instance == nil)
  }
}

private final class Token: Sendable {}

private final class SubscriptionHolder: Sendable {
  let subscription = LockedValue<MMKVSubscription?>(nil)
}
