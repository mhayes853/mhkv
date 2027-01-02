import CMHKV
import Foundation
import MHKV
import Testing

// A call to the C interface is never the whole of an expectation: `#expect(f("key"))` is
// written as `#expect(f("key") == true)`. Swift Testing takes a lone call apart and evaluates
// its arguments before making it, by which time the C string that Swift made for a string
// argument, or the pointer it made for an array, no longer points anywhere.

/// A status other than `MHKV_OK` from the C interface.
struct CStatusError: Error, Equatable {
  let status: mhkv_status
}

/// A store opened through the C interface.
///
/// The handle is closed by hand, as a binding would close it, and not when this is released:
/// Swift may release a value straight after its last use, which is before the call that the
/// handle was read for has been made.
struct CStore {
  let handle: OpaquePointer

  init(
    id: String = "mmkv.default",
    directory: String = temporaryRootDirectory(),
    mode: mhkv_mode = MHKV_MODE_SINGLE_PROCESS,
    configure: (OpaquePointer) -> Void = { _ in }
  ) throws {
    if isWASI && mode == MHKV_MODE_MULTI_PROCESS { try Test.cancel("WASI has no file locks.") }
    let configuration = mhkv_configuration_create(directory, mode)
    defer { mhkv_configuration_destroy(configuration) }
    mhkv_configuration_set_id(configuration, id)
    configure(configuration)
    var handle: OpaquePointer?
    let status = mhkv_store_open(configuration, &handle)
    guard status == MHKV_OK, let handle else { throw CStatusError(status: status) }
    self.handle = handle
  }

  func destroy() {
    mhkv_store_destroy(self.handle)
  }

  /// The keys at or under `prefix`.
  func keys(under prefix: String, separator: String? = nil) -> [String] {
    self.readKeys { mhkv_store_keys_under(self.handle, prefix, separator, $0, $1, $2, $3) }
  }

  /// The string stored under `key`, read the way a binding reads a value whose size it does
  /// not know: by asking for the size, and then reading into a buffer of that size.
  func string(forKey key: String) -> String? {
    var length = 0
    guard mhkv_store_get_string(self.handle, key, nil, 0, &length) else { return nil }
    var buffer = [CChar](repeating: 0, count: length + 1)
    guard
      mhkv_store_get_string(self.handle, key, &buffer, buffer.count, &length),
      length < buffer.count
    else { return nil }
    return String(decoding: buffer[..<length].map { UInt8(bitPattern: $0) }, as: UTF8.self)
  }

  /// The bytes stored under `key`.
  func bytes(forKey key: String) -> [UInt8]? {
    var count = 0
    guard mhkv_store_value_size(self.handle, key, &count) else { return nil }
    var buffer = [UInt8](repeating: 0, count: count)
    guard
      mhkv_store_get_bytes(self.handle, key, &buffer, buffer.count, &count),
      count == buffer.count
    else { return nil }
    return buffer
  }

  /// The list of strings stored under `key`.
  func strings(forKey key: String) -> [String]? {
    var size = 0
    var count = 0
    guard mhkv_store_get_strings(self.handle, key, nil, 0, &size, &count) else { return nil }
    var buffer = [CChar](repeating: 0, count: size)
    guard
      mhkv_store_get_strings(self.handle, key, &buffer, buffer.count, &size, &count),
      size == buffer.count
    else { return nil }
    let strings = unpacked(buffer)
    return strings.count == count ? strings : nil
  }

  /// Every key in the store.
  func keys() -> [String] {
    self.readKeys { mhkv_store_keys(self.handle, $0, $1, $2, $3) }
  }

  /// Reads a list of keys by asking `read` for its size and then for the list. Keys can expire or be
  /// written between the two calls, so the list can have become shorter, or too long for the buffer.
  private func readKeys(
    _ read: (
      UnsafeMutablePointer<CChar>?, Int, UnsafeMutablePointer<Int>, UnsafeMutablePointer<Int>
    ) -> Void
  ) -> [String] {
    var size = 0
    var count = 0
    read(nil, 0, &size, &count)
    while true {
      var buffer = [CChar](repeating: 0, count: size)
      read(&buffer, buffer.count, &size, &count)
      guard size <= buffer.count else { continue }
      let keys = unpacked(Array(buffer[..<size]))
      precondition(keys.count == count)
      return keys
    }
  }
}

/// `strings` as the C interface takes a list of them: end to end, each followed by a NUL.
func packed(_ strings: [String]) -> [CChar] {
  strings.flatMap(\.utf8CString)
}

/// The strings of a packed list.
func unpacked(_ list: [CChar]) -> [String] {
  list.split(separator: 0, omittingEmptySubsequences: false)
    .dropLast()
    .map { String(decoding: $0.map { UInt8(bitPattern: $0) }, as: UTF8.self) }
}

/// A store and a recorder, for a callback that reads the store and records what it read.
final class CReadingContext: Sendable {
  nonisolated(unsafe) let store: OpaquePointer
  let recorder: CCallbackRecorder

  init(store: OpaquePointer, recorder: CCallbackRecorder) {
    self.store = store
    self.recorder = recorder
  }
}

/// Collects what the callbacks of the C interface are called with, as their context.
final class CCallbackRecorder: Sendable {
  private let lock = NSLock()
  nonisolated(unsafe) private var recordedEvents = [String]()
  nonisolated(unsafe) private var recordedMessages = [[UInt8]]()
  nonisolated(unsafe) private var recordedReleases = 0

  /// Every call, as a line of text.
  var events: [String] {
    self.lock.withLock { self.recordedEvents }
  }

  /// Every message a change transport was given.
  var messages: [[UInt8]] {
    self.lock.withLock { self.recordedMessages }
  }

  /// How often the context was released.
  var releases: Int {
    self.lock.withLock { self.recordedReleases }
  }

  /// Whether the context has been released once, waiting a while for it.
  ///
  /// Logging and integrity failures are shared by the whole process, so another test's store
  /// can be in the middle of calling the callback when it is replaced or cancelled. The context
  /// is then released when that call returns.
  var isReleasedOnce: Bool {
    for _ in 0..<5000 where self.releases == 0 {
      usleep(1000)
    }
    return self.releases == 1
  }

  /// The recorder as a callback's context. The test keeps the recorder alive.
  var context: UnsafeMutableRawPointer {
    Unmanaged.passUnretained(self).toOpaque()
  }

  func record(_ event: String) {
    self.lock.withLock { self.recordedEvents.append(event) }
  }

  static func from(_ context: UnsafeMutableRawPointer?) -> CCallbackRecorder {
    Unmanaged<CCallbackRecorder>.fromOpaque(context!).takeUnretainedValue()
  }

  static let release: mhkv_context_release = { context in
    let recorder = CCallbackRecorder.from(context)
    recorder.lock.withLock { recorder.recordedReleases += 1 }
  }

  static let onSend: mhkv_change_send = { context, message, size in
    let message = [UInt8](UnsafeRawBufferPointer(start: message, count: size))
    let recorder = CCallbackRecorder.from(context)
    recorder.lock.withLock { recorder.recordedMessages.append(message) }
  }

  /// Records one event for each batch, its parts joined with commas: `key:<name>` for each key of
  /// a local batch, `external-key:<name>` for each key of an external one, and for a whole-store
  /// batch `external`, `resumed`, `restored` or `closed`. A batch whose fields disagree with its
  /// kind records `unexpected`.
  static let onChange: mhkv_change_callback = { context, batch in
    let batch = batch.pointee
    let keys = batch.keys.map { keys in (0..<batch.key_count).map { String(cString: keys[$0]) } }
    let event: String
    switch Int32(batch.kind) {
    case MHKV_CHANGE_LOCAL_KEYS
    where batch.whole_store_reason == MHKV_WHOLE_STORE_REASON_NONE && !batch.is_external
      && batch.key_count > 0:
      event = (keys ?? []).map { "key:\($0)" }.joined(separator: ",")
    case MHKV_CHANGE_EXTERNAL_KEYS
    where batch.whole_store_reason == MHKV_WHOLE_STORE_REASON_NONE && batch.is_external
      && batch.key_count > 0:
      event = (keys ?? []).map { "external-key:\($0)" }.joined(separator: ",")
    case MHKV_CHANGE_WHOLE_STORE where batch.key_count == 0 && batch.keys == nil:
      switch (batch.whole_store_reason, batch.is_external) {
      case (MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE, true): event = "external"
      case (MHKV_WHOLE_STORE_REASON_RESUMED, true): event = "resumed"
      case (MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP, false): event = "restored"
      case (MHKV_WHOLE_STORE_REASON_CLOSED, false): event = "closed"
      default: event = "unexpected"
      }
    default:
      event = "unexpected"
    }
    CCallbackRecorder.from(context).record(event)
  }

  /// Records `<level> <file>:<line> <function> <text>`.
  static let onLog: mhkv_log_callback = { context, level, text, file, function, line in
    CCallbackRecorder.from(context)
      .record(
        "\(level) \(String(cString: file)):\(line) \(String(cString: function)) "
          + String(cString: text)
      )
  }

  /// Records `<kind> <id>`.
  static let onIntegrityFailure: mhkv_integrity_failure_callback = { context, id, kind in
    CCallbackRecorder.from(context).record("\(kind) \(String(cString: id))")
  }
}
