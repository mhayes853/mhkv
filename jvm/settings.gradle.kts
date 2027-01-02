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
val bindings = mapOf(
  "kotlin" to listOf("mhkv", "mhkv-coroutines", "mhkv-serialization"),
  "java" to listOf("mhkv-java", "mhkv-java-jackson", "mhkv-java-gson", "mhkv-java-protobuf")
)
for ((binding, modules) in bindings) {
  for (module in modules) {
    include(":$module")
    project(":$module").projectDir = file("../$binding/$module")
  }
}
