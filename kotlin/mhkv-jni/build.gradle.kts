plugins {
  `java-library`
}

val storeDirectory = layout.buildDirectory.dir("store")

val buildStore =
  registerStoreLibrary("buildStore", storeDirectory, "libmhkv.${Host.libraryExtension}")
// Both run `swift build` in the same directory.
buildStore { mustRunAfter(":mhkv:buildStore") }

val jniLibrary = layout.buildDirectory.file("jni/libmhkv_jni.${Host.libraryExtension}")

val buildJniLibrary = tasks.register<Exec>("buildJniLibrary") {
  description = "Builds the library that joins the store to the JVM."
  val source = file("src/main/c/jni.c")
  val javaHome = File(System.getProperty("java.home"))
  inputs.files(source, storeHeader)
  inputs.files(buildStore)
  outputs.file(jniLibrary)
  commandLine(
    listOf(
      compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-fPIC",
      "-fvisibility=hidden", "-shared", source.path,
      "-I$javaHome/include", "-I$javaHome/include/${if (Host.isMac) "darwin" else "linux"}",
      "-I${storeHeader.parent}", "-L${storeDirectory.get().asFile}", "-lmhkv", "-lpthread",
      "-o", jniLibrary.get().asFile.path
    ) +
      // Finds the store beside it.
      if (Host.isMac) {
        listOf("-Wl,-rpath,@loader_path", "-Wl,-install_name,@rpath/libmhkv_jni.dylib", "-mmacosx-version-min=13.0")
      } else {
        listOf("-Wl,-rpath,\$ORIGIN", "-Wl,--no-undefined")
      }
  )
}

tasks.processResources {
  into("io/github/mhayes853/mhkv/native/${Host.platform}") {
    from(buildJniLibrary)
    from(buildStore) { include("*.${Host.libraryExtension}") }
  }
}

java {
  withSourcesJar()
}

testing {
  suites.named<JvmTestSuite>("test") { useJUnitJupiter(libs.versions.junit) }
}

tasks.test {
  systemProperty("mhkv.header", storeHeader.path)
  inputs.file(storeHeader)
}

publishing {
  publications.create<MavenPublication>("maven") { from(components["java"]) }
}
