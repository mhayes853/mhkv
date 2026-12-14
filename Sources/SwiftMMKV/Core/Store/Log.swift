import CSwiftMMKVCrypto

/// The core's log messages, as MMKV's `MMKVInfo`, `MMKVWarning`, and `MMKVError` write them.
///
/// A message goes to the handler if there is one, and otherwise to standard error, or on Android
/// to the system log, so that a problem with a store's files is visible while debugging. Messages
/// below ``minimumLevel`` are not made at all.
enum Log {
  enum Level: Int32, Sendable {
    case info = 1
    case warning = 2
    case error = 3
  }

  /// Receives every message at or above ``minimumLevel``. The locks of the store the message is
  /// about may be held, so a handler must not call back into a store.
  typealias Handler =
    @Sendable (
      _ level: Level, _ message: String, _ file: StaticString, _ function: StaticString,
      _ line: UInt
    ) -> Void

  /// What ``minimumLevel`` is stored as when nothing is logged.
  private static let noLevel: Int64 = 4

  nonisolated(unsafe) private static let minimum: UnsafeMutablePointer<Int64> = {
    let pointer = UnsafeMutablePointer<Int64>.allocate(capacity: 1)
    pointer.initialize(to: Int64(Level.warning.rawValue))
    return pointer
  }()

  private static let lock = ThreadLock()
  nonisolated(unsafe) private static var handler: Handler?

  /// The least severe level that is logged, which starts as ``Level/warning``, or `nil` to log
  /// nothing.
  static var minimumLevel: Level? {
    get { Level(rawValue: Int32(swiftmmkv_atomic_load(Self.minimum))) }
    set { swiftmmkv_atomic_store(Self.minimum, newValue.map { Int64($0.rawValue) } ?? Self.noLevel) }
  }

  /// Sets what receives the messages, for the whole process, or with `nil` has them written to
  /// standard error again.
  static func setHandler(_ handler: Handler?) {
    Self.lock.withLock { Self.handler = handler }
  }

  @inline(__always)
  static func info(
    _ message: @autoclosure () -> String,
    file: StaticString = #fileID,
    function: StaticString = #function,
    line: UInt = #line
  ) {
    Self.log(.info, message(), file: file, function: function, line: line)
  }

  @inline(__always)
  static func warning(
    _ message: @autoclosure () -> String,
    file: StaticString = #fileID,
    function: StaticString = #function,
    line: UInt = #line
  ) {
    Self.log(.warning, message(), file: file, function: function, line: line)
  }

  @inline(__always)
  static func error(
    _ message: @autoclosure () -> String,
    file: StaticString = #fileID,
    function: StaticString = #function,
    line: UInt = #line
  ) {
    Self.log(.error, message(), file: file, function: function, line: line)
  }

  @inline(__always)
  private static func log(
    _ level: Level,
    _ message: @autoclosure () -> String,
    file: StaticString,
    function: StaticString,
    line: UInt
  ) {
    guard Int64(level.rawValue) >= swiftmmkv_atomic_load(Self.minimum) else { return }
    Self.emit(level, message(), file: file, function: function, line: line)
  }

  @inline(never)
  private static func emit(
    _ level: Level,
    _ message: String,
    file: StaticString,
    function: StaticString,
    line: UInt
  ) {
    if let handler = Self.lock.withLock({ Self.handler }) {
      handler(level, message, file, function, line)
      return
    }
    "\(function)".withCString { function in
      message.withCString { swiftmmkv_log_write(level.rawValue, function, $0) }
    }
  }
}
