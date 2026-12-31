pluginManagement {
  repositories {
    gradlePluginPortal()
    mavenCentral()
  }
}

dependencyResolutionManagement {
  repositories {
    mavenCentral()
  }
}

rootProject.name = "mhkv-jvm"

include(":mhkv-jni")
for (module in listOf("mhkv", "mhkv-coroutines", "mhkv-serialization")) {
  include(":$module")
  project(":$module").projectDir = file("../kotlin/$module")
}

for (module in listOf("mhkv-java", "mhkv-java-jackson", "mhkv-java-gson", "mhkv-java-protobuf")) {
  include(":$module")
  project(":$module").projectDir = file("../java/$module")
}
