/// Carries messages between the processes that share multi-process stores, so that each one hears
/// of the others' writes.
///
/// Without one, a store uses Darwin notifications on Apple platforms, and `inotify` on Linux and
/// Android. Conform to this to use something else, such as a socket:
///
/// ```swift
/// struct SocketTransport: MMKVChangeTransport {
///   let socket: Socket
///
///   func send(_ message: [UInt8]) {
///     self.socket.write(message)
///   }
///
///   func receive(_ onMessage: @escaping @Sendable ([UInt8]) -> Void) -> MMKVSubscription {
///     let id = self.socket.addReader(onMessage)
///     return MMKVSubscription { self.socket.removeReader(id) }
///   }
/// }
///
/// let configuration = MMKVConfiguration(
///   directory: directory,
///   mode: .multiProcess,
///   externalChanges: .transport(SocketTransport(socket: socket))
/// )
/// ```
///
/// The processes still have to share the store's files. A message only says that a store changed, and
/// holds no keys or values, so one that is lost, late, repeated, or out of order does no harm: every
/// read and write looks for changes anyway, and only listeners hear of a change later. What a message
/// is made of can change from one version of the package to the next, and a store that is given one it
/// does not understand, such as an empty one, looks for changes.
public protocol MMKVChangeTransport: Sendable {
  /// Sends `message` to the other processes. Sending it to this one as well is harmless.
  ///
  /// This is called after each write, or after the last of those that come within a millisecond of
  /// each other, once the store's locks are released. It runs on the thread that wrote or on a
  /// background one, so it should return quickly, and it must not write to the store.
  ///
  /// The other processes look for the change when the message arrives, so a transport for files that
  /// other processes do not see at once has to wait until they do.
  func send(_ message: [UInt8])

  /// Calls `onMessage`, on any thread, with each message another process sends, until the
  /// subscription is cancelled.
  ///
  /// Each store calls this when it gets its first listener, and cancels the subscription when it has
  /// none or is suspended or closed. Every store that uses the transport should be given every
  /// message, and tells which are for it.
  func receive(_ onMessage: @escaping @Sendable ([UInt8]) -> Void) -> MMKVSubscription
}
