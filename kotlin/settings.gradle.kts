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

rootProject.name = "mhkv-kotlin"

include(":mhkv", ":mhkv-jni", ":mhkv-coroutines", ":mhkv-serialization")
