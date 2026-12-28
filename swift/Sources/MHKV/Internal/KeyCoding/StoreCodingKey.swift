#if !hasFeature(Embedded)
  /// A coding key for a store key that has no coding key of its own.
  struct StoreCodingKey: CodingKey {
    let stringValue: String
    let intValue: Int?

    init(stringValue: String) {
      self.stringValue = stringValue
      self.intValue = nil
    }

    init(intValue: Int) {
      self.stringValue = String(intValue)
      self.intValue = intValue
    }
  }
#endif
