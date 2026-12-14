#if Logging
  import Logging
#endif

/// Where the core's log messages go, for ``MMKVLog``.
///
/// The core prints messages itself until it is given a handler, so it is only given one while
/// there is somewhere to send them: a handler of the app's, or with the `Logging` trait a logger.
enum LogSink {
  typealias Handler = @Sendable (MMKVLog.Message) -> Void

  private struct Destination {
    var handler: Handler?
    #if Logging
      var logger: Logger?

      /// The logger is made when it is first needed, so that it is made by whatever logging
      /// system the app has bootstrapped by then.
      mutating func resolveLogger() -> Logger {
        if let logger = self.logger { return logger }
        let logger = Logger(label: "swift-mmkv")
        self.logger = logger
        return logger
      }
    #endif
  }

  private static let destination = Lock(Destination())

  static var minimumLevel: MMKVLog.Level? {
    get { Log.minimumLevel.flatMap { MMKVLog.Level(rawValue: Int($0.rawValue)) } }
    set { Log.minimumLevel = newValue.flatMap { Log.Level(rawValue: Int32($0.rawValue)) } }
  }

  static func setHandler(_ handler: Handler?) {
    self.destination.withLock { destination in
      destination.handler = handler
      #if Logging
        Log.setHandler(self.callback)
      #else
        Log.setHandler(handler == nil ? nil : self.callback)
      #endif
    }
  }

  /// Sends messages to the logger when nothing else has been asked for. Called before the
  /// core is first used, and does nothing without the `Logging` trait.
  static func prepare() {
    #if Logging
      _ = self.installLoggerCallback
    #endif
  }

  #if Logging
    static var logger: Logger {
      get { self.destination.withLock { $0.resolveLogger() } }
      set {
        self.prepare()
        self.destination.withLock { $0.logger = newValue }
      }
    }

    private static let installLoggerCallback: Void = {
      Log.setHandler(LogSink.callback)
    }()
  #endif

  private static let callback: Log.Handler = { level, text, file, function, line in
    guard let level = MMKVLog.Level(rawValue: Int(level.rawValue)) else { return }
    let message = MMKVLog.Message(
      level: level,
      text: text,
      file: "\(file)",
      function: "\(function)",
      line: Int(line)
    )
    LogSink.deliver(message)
  }

  /// Logs a message of this package's own, which goes where the core's messages go. Without a
  /// handler or the `Logging` trait there is nowhere in Swift to send it, and it is dropped.
  static func log(
    _ level: MMKVLog.Level,
    _ text: @autoclosure () -> String,
    file: String = #fileID,
    function: String = #function,
    line: Int = #line
  ) {
    guard let minimumLevel = self.minimumLevel, level.rawValue >= minimumLevel.rawValue else {
      return
    }
    self.deliver(
      MMKVLog.Message(level: level, text: text(), file: file, function: function, line: line)
    )
  }

  private static func deliver(_ message: MMKVLog.Message) {
    #if Logging
      let (handler, logger) = self.destination.withLock { destination in
        (destination.handler, destination.handler == nil ? destination.resolveLogger() : nil)
      }
      if let handler {
        handler(message)
      } else if let logger {
        logger.log(
          level: Logger.Level(message.level),
          "\(message.text)",
          source: "MMKV",
          file: message.file,
          function: message.function,
          line: UInt(message.line)
        )
      }
    #else
      let handler = self.destination.withLock { $0.handler }
      handler?(message)
    #endif
  }
}
