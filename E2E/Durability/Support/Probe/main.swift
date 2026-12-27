import Foundation
import MHKV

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

private func generation(_ argument: String) throws -> Int {
  guard let generation = Int(argument), (1...999).contains(generation) else {
    throw Failure("expected rewrite generation")
  }
  return generation
}

/// The exact contents a named fixture must hold, and whether its store is multi-process.
private func fixture(_ arguments: [String]) throws -> (expected: [String: Int32], shared: Bool) {
  switch (arguments.first, arguments.count) {
  case ("single", 1): return (["first": 1], false)
  case ("pair", 1): return (["first": 1, "second": 2], false)
  case (let name?, 2):
    guard let scenario = RewriteScenario(rawValue: name) else { throw Failure("unknown rewrite") }
    var expected = [String: Int32]()
    for index in 0..<rowCount { expected["row-\(index)"] = Int32(index + 1) }
    expected["row-\(rowCount - 1)"] = Int32(rowCount + (try generation(arguments[1])) - 1)
    return (expected, scenario.shared)
  case ("shared", 1):
    var expected = [String: Int32]()
    for index in 0..<keysPerWriter {
      expected["a-\(index)"] = Int32(index)
      expected["b-\(index)"] = Int32(index)
    }
    return (expected, true)
  default: throw Failure("unknown fixture")
  }
}

func run(_ arguments: [String]) throws {
  guard arguments.count >= 2 else { throw Failure("expected an operation and directory") }
  let operation = arguments[0]
  let root = URL(fileURLWithPath: arguments[1], isDirectory: true)
  let extra = Array(arguments.dropFirst(2))

  func argument() throws -> String {
    guard extra.count == 1 else { throw Failure("\(operation) expects one argument") }
    return extra[0]
  }
  func directory() throws -> URL {
    URL(fileURLWithPath: try argument(), isDirectory: true)
  }
  func chaosRound() throws -> Round {
    let round = try Round(root, extra)
    // Extended runs can spend minutes flushing and trimming on slower disks.
    if round.parameter > 1_000 || round.workers > 4 { alarm(600) }
    return round
  }

  switch operation {
  case "initialize-accounts": try initializeAccounts(root)
  case "persistence": try chaosRound().persistence()
  case "transfers": try chaosRound().transfers()
  case "counters": try chaosRound().counters()
  case "lock": try Round(root, extra).lockDeath()
  case "checkpoint": try checkpoint(root, extra)
  case "expiry": try expiry(root, extra)
  case "validate": try validate(root)
  case "rewrite", "check-rewrite":
    let writing = operation == "rewrite"
    guard extra.count == (writing ? 3 : 2), let scenario = RewriteScenario(rawValue: extra[1])
    else {
      throw Failure("expected checkpoint directory, rewrite scenario and generation for writes")
    }
    let work = URL(fileURLWithPath: extra[0], isDirectory: true)
    if writing {
      try rewrite(root, work: work, generation: generation(extra[2]), scenario: scenario)
    } else {
      try checkRewrite(root, work: work, scenario: scenario)
    }
  case "interrupt-recovery": try interruptRecovery(root, work: directory())
  case "stale-journal": try staleJournal(root, directory())
  case "overwrite": try overwrite(root, directory())
  case "lost-append": try lostAppend(root, directory(), releaseBeforeSync: false)
  case "release-sync": try lostAppend(root, directory(), releaseBeforeSync: true)
  case "write": try writeShared(root, engine: argument())
  case "recover", "read", "reference":
    let (expected, shared) = try fixture(extra)
    try verifyIntegers(
      root,
      reader: operation == "reference" ? "reference" : "swift",
      shared: shared,
      recovering: operation == "recover",
      expected: expected
    )
  default: throw Failure("unknown operation \(operation)")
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
