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

include(":mhkv-java")
project(":mhkv-java").projectDir = file("../java/mhkv-java")
