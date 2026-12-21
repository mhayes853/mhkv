import Foundation
import MMKVReference
import SwiftMMKV

struct Failure: Error, CustomStringConvertible {
  let description: String

  init(_ description: String) {
    self.description = description
  }
}

func check(_ condition: Bool, _ message: @autoclosure () -> String) throws {
  if !condition { throw Failure(message()) }
}

func openSwift(_ root: URL, shared: Bool = false, readOnly: Bool = false) throws -> MMKVStore {
  try MMKVStore(
    MMKVConfiguration(
      id: "store",
      directory: MMKVDirectory(path: root.path),
      mode: shared ? .multiProcess : .singleProcess,
      isReadOnly: readOnly
    )
  )
}

enum Fixture: String {
  case single, pair, rows, shared

  var isMultiProcess: Bool { self == .rows || self == .shared }

  func verify(count: Int, read: (String) -> Int32?) throws {
    func expect(_ key: String, _ expected: Int32) throws {
      let actual = read(key)
      try check(
        actual == expected,
        "\(key) expected \(expected), got \(String(describing: actual))"
      )
    }
    switch self {
    case .single:
      try check(count == 1, "expected one key, got \(count)")
      try expect("first", 1)
    case .pair:
      try check(count == 2, "expected two keys, got \(count)")
      try expect("first", 1)
      try expect("second", 2)
      try check(read("third") == nil, "lost append is still visible")
    case .rows:
      try check(count == rowCount, "expected \(rowCount) rows, got \(count)")
      for index in 0..<rowCount {
        try expect("row-\(index)", Int32(index + 1))
      }
    case .shared:
      try check(count == 2 * keysPerWriter, "expected \(2 * keysPerWriter) keys, got \(count)")
      for prefix in ["a", "b"] {
        for index in 0..<keysPerWriter {
          try expect("\(prefix)-\(index)", Int32(index))
        }
      }
    }
  }
}

func run(_ arguments: [String]) throws {
  guard arguments.count >= 2 else { throw Failure("expected an operation and directory") }
  let root = URL(fileURLWithPath: arguments[1], isDirectory: true)
  let extra = arguments.dropFirst(2)
  switch arguments[0] {
  case "initialize-accounts": return try initializeAccounts(root)
  case "persistence", "transfers", "counters":
    let round = try Round(root, extra)
    // Extended runs can spend minutes flushing and trimming on slower disks.
    if round.parameter > 1_000 || round.workers > 4 { alarm(600) }
    switch arguments[0] {
    case "persistence": return try round.persistence()
    case "transfers": return try round.transfers()
    default: return try round.counters()
    }
  case "lock": return try Round(root, extra).lockDeath()
  case "checkpoint": return try checkpoint(root, Array(extra))
  case "validate": return try validate(root)
  default: break
  }
  guard arguments.count == 3 else { throw Failure("missing fixture or destination") }
  let argument = arguments[2]
  switch arguments[0] {
  case "overwrite":
    try overwrite(root, URL(fileURLWithPath: argument, isDirectory: true))
  case "lost-append", "release-sync":
    try lostAppend(
      root,
      URL(fileURLWithPath: argument, isDirectory: true),
      releaseBeforeSync: arguments[0] == "release-sync"
    )
  case "rewrite":
    try rewrite(root, work: URL(fileURLWithPath: argument, isDirectory: true))
  case "check-rewrite":
    try checkRewrite(root, work: URL(fileURLWithPath: argument, isDirectory: true))
  case "write":
    try writeShared(root, engine: argument)
  case "recover", "read", "reference":
    guard let fixture = Fixture(rawValue: argument) else { throw Failure("unknown fixture") }
    if arguments[0] != "reference" {
      let recover = arguments[0] == "recover"
      let store = try openSwift(root, shared: fixture.isMultiProcess, readOnly: !recover)
      defer { store.close() }
      try fixture.verify(count: store.count) { store.value(forKey: $0, as: Int32.self) }
      if recover { try store.sync() }
      print("  Swift verified all values (count \(store.count))")
    } else {
      var configuration = ReferenceStore.Configuration(id: "store", directory: root.path)
      configuration.isMultiProcess = fixture.isMultiProcess
      configuration.isReadOnly = true
      let store = try ReferenceStore(configuration)
      defer { store.close() }
      try fixture.verify(count: store.count, read: store.int32(forKey:))
      print("  C++ verified all values (count \(store.count))")
    }
  default:
    throw Failure("unknown operation \(arguments[0])")
  }
}

// Bound even a process stuck inside a store operation or a file lock.
alarm(60)
do {
  try run(Array(CommandLine.arguments.dropFirst()))
} catch {
  FileHandle.standardError.write(Data("\(error)\n".utf8))
  exit(1)
}
