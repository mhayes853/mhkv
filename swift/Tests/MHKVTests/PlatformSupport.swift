import CMHKV
import MHKV
import Testing

// What a test can need that not every platform has. A test that asks for one of these is skipped
// where it is missing.

extension Trait where Self == ConditionTrait {
  /// For a test that starts a thread, or waits for one.
  static var needsThreads: Self { .disabled(if: isWASI, "WASI has no threads.") }
}

var isWASI: Bool {
  #if os(WASI)
    true
  #else
    false
  #endif
}

/// The mode of a store, with a multi-process one on every platform, so that a test that is skipped
/// where the mode is unavailable still compiles there.
enum StoreMode {
  case singleProcess
  case multiProcess

  /// The mode, skipping the test where the platform does not have it.
  func configured() throws -> MMKVConfiguration.Mode {
    switch self {
    case .singleProcess: return .singleProcess
    case .multiProcess:
      #if os(WASI)
        try Test.cancel("WASI has no file locks.")
      #else
        return .multiProcess
      #endif
    }
  }
}

extension mhkv_mode {
  /// The modes the platform does not have.
  static var unavailable: [Self] {
    isWASI ? [MHKV_MODE_MULTI_PROCESS] : []
  }
}

#if os(WASI)
  // WASI has neither Foundation's threads nor Dispatch. The tests that use them are skipped, but
  // still have to compile.

  final class Thread: Sendable {
    let isFinished = false
    init(_ body: @escaping @Sendable () -> Void) {}
    func start() { fatalError("Mark the test as '.needsThreads'.") }
    static func detachNewThread(_ body: @escaping @Sendable () -> Void) { Thread(body).start() }
    static func sleep(forTimeInterval interval: Double) {}
  }

  struct DispatchTimeInterval {
    static func seconds(_ count: Int) -> Self { Self() }
    static func milliseconds(_ count: Int) -> Self { Self() }
  }

  struct DispatchTime {
    static func now() -> Self { Self() }
    static func + (time: Self, interval: DispatchTimeInterval) -> Self { time }
    static func + (time: Self, seconds: Double) -> Self { time }
    static func < (lhs: Self, rhs: Self) -> Bool { false }
  }

  enum DispatchTimeoutResult {
    case success
    case timedOut
  }

  final class DispatchSemaphore: Sendable {
    init(value: Int) {}
    @discardableResult
    func signal() -> Int { 0 }
    func wait() {}
    func wait(timeout: DispatchTime) -> DispatchTimeoutResult { .timedOut }
  }

  final class DispatchGroup: Sendable {
    func enter() {}
    func leave() {}
    func wait(timeout: DispatchTime) -> DispatchTimeoutResult { .timedOut }
  }

  struct DispatchQueue {
    static func global() -> Self { Self() }
    static func concurrentPerform(iterations: Int, execute body: (Int) -> Void) {}
    func asyncAfter(deadline: DispatchTime, execute body: @escaping @Sendable () -> Void) {}
  }
#endif
