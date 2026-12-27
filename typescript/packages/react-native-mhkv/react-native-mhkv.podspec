require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))
repo_root = File.expand_path("../../..", __dir__)

# Xcode builds a Swift package that a static library depends on, but tells nothing to link it. Its
# objects go into the pod's own library, so that an app does not need dynamic frameworks. These are
# the targets of MHKVC. A pod that is a dynamic framework links the package, and ignores this.
package_objects = %w[MHKVC CMHKV MHKV CMHKVCrypto _MHKVFoundation].map do |target|
  "\"$(PODS_CONFIGURATION_BUILD_DIR)/#{target}.o\""
end

Pod::Spec.new do |s|
  s.name         = "react-native-mhkv"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://github.com/mhayes853/mhkv"
  s.license      = "MIT"
  s.authors      = "mhkv"

  s.platforms    = { :ios => "16.0" }
  s.source       = { :git => "https://github.com/mhayes853/mhkv.git", :tag => "#{s.version}" }

  s.source_files = "ios/**/*.{h,m,mm}", "cpp/**/*.{h,cpp}"
  s.public_header_files = "ios/**/*.h"

  s.pod_target_xcconfig = {
    "CLANG_CXX_LANGUAGE_STANDARD" => "c++20",
    "HEADER_SEARCH_PATHS" => "\"$(PODS_TARGET_SRCROOT)/cpp\" \"#{repo_root}/swift/Sources/CMHKV/include\"",
    "OTHER_LIBTOOLFLAGS" => package_objects.join(" ")
  }
  # What the package links.
  s.libraries = "z"

  install_modules_dependencies(s)

  if respond_to?(:spm_dependency) && File.exist?(File.join(repo_root, "Package.swift"))
    spm_dependency(
      s,
      url: repo_root,
      requirement: { :kind => "upToNextMajorVersion", :minimumVersion => "0.0.0" },
      products: ["MHKVC"]
    )
  end
end
