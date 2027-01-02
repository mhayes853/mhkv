import MHKV
import WASILibc

@main
struct EmbeddedSmoke {
  static func main() {
    smokeTestCInterface()
    do {
      try smokeTestStore(encryption: nil)
      try smokeTestStore(encryption: .aes128(key: "0123456789abcdef"))
      try smokeTestValues()
      try smokeTestSeveralKeys()
      try smokeTestTypedKeys()
      try smokeTestExpiry()
      try smokeTestBackup()
      try smokeTestChangeTransport()
    } catch {
      fail("a store threw \(error.message)")
    }
    print("The library works in Embedded Swift.")
  }
}

/// Ends the program with a failure unless `condition` is true. `precondition` would end it with no
/// word of which check failed.
func expect(_ condition: Bool, function: StaticString = #function, line: Int = #line) {
  if !condition {
    fail("a check failed in \(function), line \(line)")
  }
}

private func fail(_ message: String) -> Never {
  print("error: \(message)")
  exit(1)
}
