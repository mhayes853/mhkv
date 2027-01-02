/// How a multi-process store tells others of its writes, and hears of theirs.
enum ChangeNotifications: Sendable, Hashable {
  case none
  /// Those of the operating system, where there are any.
  case system
  case transport(AnyChangeTransport)
}

/// An ``MMKVChangeTransport`` of any type, which Embedded Swift can only hold as closures.
///
/// A transport need not be comparable, so two of these are equal when they are the same object.
final class AnyChangeTransport: Sendable, Hashable {
  typealias Receive = @Sendable (@escaping @Sendable ([UInt8]) -> Void) -> MMKVSubscription

  let send: @Sendable ([UInt8]) -> Void
  /// `nil` if the stores are handed their messages, with `MMKVStore.receiveChangeMessage(_:)`.
  let receive: Receive?

  init(send: @escaping @Sendable ([UInt8]) -> Void, receive: Receive?) {
    self.send = send
    self.receive = receive
  }

  static func == (lhs: AnyChangeTransport, rhs: AnyChangeTransport) -> Bool {
    lhs === rhs
  }

  func hash(into hasher: inout Hasher) {
    hasher.combine(ObjectIdentifier(self))
  }
}
