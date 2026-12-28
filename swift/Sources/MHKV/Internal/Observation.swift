#if canImport(Observation) && !hasFeature(Embedded)
  import Observation
#endif

// MARK: - _Observable

/// `Observable` where the platform has the Observation framework, so that a type can conform
/// without checking for the framework itself.
#if canImport(Observation) && !hasFeature(Embedded)
  @available(macOS 14.0, iOS 17.0, tvOS 17.0, watchOS 10.0, *)
  protocol _Observable: Observable {}
#else
  @available(macOS 14.0, iOS 17.0, tvOS 17.0, watchOS 10.0, *)
  protocol _Observable {}
#endif

// MARK: - _ObservationRegistrar

/// An `ObservationRegistrar` that a type can store whichever OS it runs on.
///
/// `ObservationRegistrar` needs a newer OS than this package supports, so a stored property
/// cannot name it. This does nothing on an older OS, and where there is no Observation
/// framework, as in Embedded Swift, which has none of the key paths it needs.
struct _ObservationRegistrar: Sendable {
  #if canImport(Observation) && !hasFeature(Embedded)
    private let registrar: (any Sendable)?
  #endif

  init() {
    #if canImport(Observation) && !hasFeature(Embedded)
      if #available(macOS 14.0, iOS 17.0, tvOS 17.0, watchOS 10.0, *) {
        self.registrar = ObservationRegistrar()
      } else {
        self.registrar = nil
      }
    #endif
  }
}

extension _ObservationRegistrar {
  func access(_ store: MMKVStore, _ property: ObservedStoreProperty) {
    #if canImport(Observation) && !hasFeature(Embedded)
      guard #available(macOS 14.0, iOS 17.0, tvOS 17.0, watchOS 10.0, *) else { return }
      (self.registrar as! ObservationRegistrar).access(store, keyPath: property.keyPath)
    #endif
  }

  func withMutation<T>(
    of store: MMKVStore,
    _ property: ObservedStoreProperty,
    _ mutation: () -> T
  ) -> T {
    #if canImport(Observation) && !hasFeature(Embedded)
      if #available(macOS 14.0, iOS 17.0, tvOS 17.0, watchOS 10.0, *) {
        return (self.registrar as! ObservationRegistrar)
          .withMutation(of: store, keyPath: property.keyPath, mutation)
      }
    #endif
    return mutation()
  }
}

/// The properties of an ``MMKVStore`` that Observation tracks.
enum ObservedStoreProperty {
  case isSuspended
  case isClosed

  #if canImport(Observation) && !hasFeature(Embedded)
    fileprivate var keyPath: KeyPath<MMKVStore, Bool> {
      switch self {
      case .isSuspended: \.isSuspended
      case .isClosed: \.isClosed
      }
    }
  #endif
}
