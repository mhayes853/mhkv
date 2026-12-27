Pod::Spec.new do |s|
  s.name           = 'NativeMMKV'
  s.version        = '1.0.0'
  s.summary        = 'Reads and writes MMKV stores from Swift through mhkv.'
  s.description    = 'The native half of the mhkv end-to-end test app.'
  s.author         = 'mhkv'
  s.homepage       = 'https://github.com/Tencent/MMKV'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :git => '' }
  s.swift_version  = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'

  # The package under test, straight from this repository's root.
  spm_dependency(
    s,
    url: File.expand_path('../../../../..', __dir__),
    requirement: { :kind => 'upToNextMajorVersion', :minimumVersion => '0.0.0' },
    products: ['MHKV']
  )
  # Xcode does not link the package into an app through a static library, so its objects go into
  # the library. react-native-mhkv.podspec does the same.
  s.pod_target_xcconfig = {
    'OTHER_LIBTOOLFLAGS' => %w[MHKV CMHKVCrypto _MHKVFoundation]
      .map { |target| "\"$(PODS_CONFIGURATION_BUILD_DIR)/#{target}.o\"" }.join(' ')
  }
  s.libraries = 'z'
end
