plugins {
  `java-library`
}

val jniLibrary = layout.buildDirectory.file("jni/${System.mapLibraryName("mhkv_jni")}")

val buildJniLibrary = tasks.register<Exec>("buildJniLibrary") {
  description = "Builds the library that joins the store to the JVM."
  val source = file("src/main/c/jni.c")
  val javaHome = File(System.getProperty("java.home"))
  // The `rpath` has it find the store beside it.
  val systemOptions = if (Host.isMac) listOf(
    "-I$javaHome/include/darwin", "-mmacosx-version-min=13.0",
    "-Wl,-rpath,@loader_path", "-Wl,-install_name,@rpath/libmhkv_jni.dylib"
  ) else listOf("-I$javaHome/include/linux", "-Wl,-rpath,\$ORIGIN", "-Wl,--no-undefined")
  inputs.files(source, storeHeader, store)
  outputs.file(jniLibrary)
  commandLine(
    listOf(
      compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-fPIC", "-fvisibility=hidden",
      "-shared", source.path, "-I$javaHome/include", "-I${storeHeader.parent}",
      "-L$storeDirectory", "-lmhkv", "-lpthread", "-o", jniLibrary.get().asFile.path
    ) + systemOptions
  )
}

tasks.processResources {
  into("io/github/mhayes853/mhkv/native/${Host.platform}") {
    from(buildJniLibrary)
    from(store) { include(System.mapLibraryName("mhkv")) }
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
