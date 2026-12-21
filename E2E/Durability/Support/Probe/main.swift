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

enum Fixture {
  case single, pair
  case rows(generation: Int)
  case shared

  init(_ arguments: ArraySlice<String>) throws {
    switch (arguments.first, arguments.count) {
    case ("single", 1): self = .single
    case ("pair", 1): self = .pair
    case ("shared", 1): self = .shared
    case ("rows", 2):
      guard let generation = arguments.last.flatMap(Int.init), (1...999).contains(generation)
      else { throw Failure("expected rewrite generation") }
      self = .rows(generation: generation)
    default: throw Failure("unknown fixture")
    }
  }

  var isMultiProcess: Bool {
    switch self {
    case .single, .pair: false
    case .rows, .shared: true
    }
  }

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
    case .rows(let generation):
      try check(count == rowCount, "expected \(rowCount) rows, got \(count)")
      for index in 0..<(rowCount - 1) {
        try expect("row-\(index)", Int32(index + 1))
      }
      try expect("row-\(rowCount - 1)", Int32(rowCount + generation - 1))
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
  case "rewrite":
    guard arguments.count == 4, let generation = Int(arguments[3]), (1...999).contains(generation)
    else { throw Failure("expected checkpoint directory and rewrite generation") }
    return try rewrite(
      root,
      work: URL(fileURLWithPath: arguments[2], isDirectory: true),
      generation: generation
    )
  case "recover", "read", "reference":
    let fixture = try Fixture(extra)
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
    return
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
  case "check-rewrite":
    try checkRewrite(root, work: URL(fileURLWithPath: argument, isDirectory: true))
  case "write":
    try writeShared(root, engine: argument)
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
