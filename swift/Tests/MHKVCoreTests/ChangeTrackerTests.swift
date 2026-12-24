import Testing

@testable import MHKV

@Suite struct ChangeTrackerTests {
  private func fingerprint(_ bytes: [UInt8]) -> UInt64 {
    bytes.withUnsafeBytes(ChangeTracker.fingerprint)
  }

  @Test func `A Value Of Up To Seven Bytes Is Its Own Fingerprint`() {
    #expect(self.fingerprint([0x2A]) == 0x0100_0000_0000_002A)
    #expect(
      self.fingerprint([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]) == 0x0707_0605_0403_0201
    )
  }

  @Test func `Short Values That Differ Only In Length Have Different Fingerprints`() {
    let fingerprints = (1...7).map { self.fingerprint([UInt8](repeating: 0, count: $0)) }
    #expect(Set(fingerprints).count == 7)
  }

  @Test func `Every Short Value Of One Byte Has A Fingerprint Of Its Own`() {
    let fingerprints = (0...255).map { self.fingerprint([UInt8($0)]) }
    #expect(Set(fingerprints).count == 256)
  }

  @Test func `A Longer Value Is Fingerprinted By Its Hash`() {
    let value: [UInt8] = [1, 2, 3, 4, 5, 6, 7, 8]
    #expect(self.fingerprint(value) == self.fingerprint(value))
    #expect(self.fingerprint(value) != self.fingerprint([1, 2, 3, 4, 5, 6, 7, 9]))
    #expect(self.fingerprint(value) != self.fingerprint([1, 2, 3, 4, 5, 6, 7]))
  }

  @Test func `Keys Sort As Strings Do, And Equivalent Ones By Their Bytes`() {
    let sorted = ["", "a", "e", "e\u{301}", "\u{e9}", "f", "f\u{301}", "\u{212b}", "z"]
      .map { Array($0.utf8) }
    for _ in 0..<20 {
      var keys = sorted.shuffled().map { String(decoding: $0, as: UTF8.self) }
      let expected = keys.sorted()
      keys.sortKeys()
      #expect(keys == expected)
      let e = keys.filter { $0 == "\u{e9}" }.map { Array($0.utf8) }
      #expect(e == [[0x65, 0xCC, 0x81], [0xC3, 0xA9]])
    }
    for count in 0...2 {
      var keys = [String](repeating: "a", count: count)
      keys.sortKeys()
      #expect(keys.count == count)
    }
  }

  /// Swift's `String` calls the two forms of "é" equal, and MMKV tells them apart.
  @Test func `Merged Changes Name Each Key Once, Told Apart By Its Bytes`() {
    var change = ContentChange.keys(["\u{e9}", "a"])
    change.merge(.keys(["a", "e\u{301}", "\u{e9}", "b"]))

    guard case .keys(let keys) = change else {
      Issue.record("The merged change names no keys.")
      return
    }
    #expect(keys.map { Array($0.utf8) } == ["\u{e9}", "a", "e\u{301}", "b"].map { Array($0.utf8) })
  }
}
