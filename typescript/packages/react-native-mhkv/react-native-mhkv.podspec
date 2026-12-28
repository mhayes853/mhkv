require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))
repo_root = File.expand_path("../../..", __dir__)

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
    "HEADER_SEARCH_PATHS" => "\"$(PODS_TARGET_SRCROOT)/cpp\" \"#{repo_root}/swift/Sources/CMHKV/include\""
  }
  # What the package links. Its objects go into the pod's static library, but not this setting.
  s.libraries = "z"

  install_modules_dependencies(s)

  # React Native defines `spm_dependency` at the top level, which makes it private.
  if respond_to?(:spm_dependency, true) && File.exist?(File.join(repo_root, "Package.swift"))
    spm_dependency(
      s,
      url: repo_root,
      requirement: { :kind => "upToNextMajorVersion", :minimumVersion => "0.0.0" },
      products: ["MHKVC"]
    )
  end
end
