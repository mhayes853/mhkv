import Foundation
import SwiftMMKV

// Measure the time in the write loops separately from the time between bursts.
let keys = (0..<10_000).map { "key-\($0)" }
let strings = (0..<10_000).map { "a string value that is not very long, number \($0)" }
func now() -> UInt64 { DispatchTime.now().uptimeNanoseconds }

func measure(_ name: String, batches: [Int], idle: TimeInterval) throws {
  let path = NSTemporaryDirectory() + "/" + UUID().uuidString
  defer { try? FileManager.default.removeItem(atPath: path) }
  var configuration = MMKVConfiguration(directory: MMKVDirectory(path: path), mode: .singleProcess)
  if CommandLine.arguments.contains("--adaptive") {
    configuration.growth = .adaptive(upTo: 4 * 1024 * 1024)
  }
  if CommandLine.arguments.contains("--opportunistic") {
    configuration.compaction = .opportunistic(after: .milliseconds(25))
  }
  let store = try MMKVStore(configuration)
  defer { store.close() }
  let count = batches.reduce(0, +)
  var latencies = [UInt64](repeating: 0, count: count)
  var active: UInt64 = 0
  var index = 0
  let start = now()
  for batch in batches {
    if index > 0 { Thread.sleep(forTimeInterval: idle) }
    let begin = now()
    for i in index..<(index + batch) {
      let j = i % keys.count
      let before = now()
      let ok = store.set(strings[j], forKey: keys[j])
      latencies[i] = now() - before
      precondition(ok)
    }
    active += now() - begin
    index += batch
  }
  let elapsed = now() - start
  for (j, key) in keys.enumerated() {
    precondition(store.value(forKey: key, as: String.self) == strings[j])
  }
  latencies.sort()
  print(
    name,
    "writes",
    count,
    "active_ns",
    active,
    "elapsed_ns",
    elapsed,
    "writes/s",
    UInt64(count) * 1_000_000_000 / active,
    "mean_ns",
    active / UInt64(count),
    "p50_ns",
    latencies[count / 2],
    "p9999_ns",
    latencies[count * 9999 / 10000],
    "max_ns",
    latencies.last!,
    ">=1ms",
    latencies.filter { $0 >= 1_000_000 }.count,
    "capacity_bytes",
    store.byteSize,
    "used_bytes",
    store.usedByteSize
  )
}

try measure("continuous", batches: [1_000_000], idle: 0)
try measure("bursts", batches: [10_000] + Array(repeating: 3_000, count: 30), idle: 0.1)
