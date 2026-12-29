import org.jetbrains.kotlin.gradle.plugin.mpp.KotlinNativeTarget

plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

// The store
//
// The libraries are in directories of their own, because one task may not read a directory that
// another writes.

val staticStoreDirectory = layout.buildDirectory.dir("store/static")
val sharedStoreDirectory = layout.buildDirectory.dir("store/shared")

val buildStaticStore =
  registerStoreLibrary("buildStaticStore", staticStoreDirectory, "libmhkv.a", "--static")
val buildSharedStore =
  registerStoreLibrary("buildSharedStore", sharedStoreDirectory, "libmhkv.${Host.libraryExtension}")
// Both run `swift build` in the same directory.
buildSharedStore { mustRunAfter(buildStaticStore) }

// Kotlin/Native

val compatibilityLibrary = layout.buildDirectory.file("compatibility/libmhkv_compatibility.a")

val buildCompatibility = tasks.register<Exec>("buildCompatibility") {
  description = "Builds what the static library needs that Kotlin/Native does not link."
  val source = file("src/nativeMain/c/compatibility.c")
  val library = compatibilityLibrary.get().asFile
  val objectFile = library.resolveSibling("compatibility.o")
  inputs.file(source)
  outputs.file(library)
  commandLine(
    "sh", "-ec", "\"$1\" -std=c11 -O2 -fPIC -c \"$2\" -o \"$3\" && ar rcs \"$4\" \"$3\"",
    "sh", compiler, source.path, objectFile.path, library.path
  )
}

// What the klib holds, by the task that builds each. The host's target is the only native one, so
// these are the libraries of its system.
val staticLibraries = buildMap {
  put(buildStaticStore, staticStoreDirectory.get().file("libmhkv.a").asFile)
  if (!Host.isMac) put(buildCompatibility, compatibilityLibrary.get().asFile)
}

val definition = layout.buildDirectory.file("cinterop/mhkv.def")

val writeDefinition = tasks.register("writeDefinition") {
  description = "Writes the definition file that cinterop reads the header with."
  val definitionFile = definition
  val headerFile = storeHeader
  val names = staticLibraries.values.joinToString(" ") { it.name }
  val directories = staticLibraries.values.joinToString(" ") { it.parent }
  inputs.file(headerFile)
  inputs.property("names", names)
  inputs.property("directories", directories)
  outputs.file(definitionFile)
  doLast {
    // Cinterop passes a `const char *` as a `String`, unless it is told not to by name. The raw
    // layer passes the bytes that the header asks for.
    val functions =
      Regex("""\b(mhkv_\w+)\(""").findAll(headerFile.readText()).map { it.groupValues[1] }.toSortedSet()
    definitionFile.get().asFile.writeText(
      """
      headers = mhkv.h
      headerFilter = mhkv.h
      noStringConversion = ${functions.joinToString(" ")}
      staticLibraries = $names
      libraryPaths = $directories
      linkerOpts.osx = -L/usr/lib/swift
      """.trimIndent() + "\n"
    )
  }
}

fun KotlinNativeTarget.linkStore() {
  compilations["test"].cinterops.create("environment") {
    definitionFile.set(file("src/nativeTest/cinterop/environment.def"))
  }
  compilations["main"].cinterops.create("mhkv") {
    definitionFile.set(definition)
    packageName = "cmhkv"
    includeDirs(storeHeader.parentFile)
    tasks.named(interopProcessingTaskName) {
      dependsOn(writeDefinition)
      // Cinterop does not track what a definition names.
      inputs.files(staticLibraries.keys)
    }
  }
}

// The JVM

val jniLibrary = layout.buildDirectory.file("jni/libmhkv_jni.${Host.libraryExtension}")

val buildJniLibrary = tasks.register<Exec>("buildJniLibrary") {
  description = "Builds the library that joins the store to the JVM."
  val source = file("src/jvmMain/c/jni.c")
  val javaHome = File(System.getProperty("java.home"))
  inputs.files(source, storeHeader)
  inputs.files(buildSharedStore)
  outputs.file(jniLibrary)
  commandLine(
    listOf(
      compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-fPIC",
      "-fvisibility=hidden", "-shared", source.path,
      "-I$javaHome/include", "-I$javaHome/include/${if (Host.isMac) "darwin" else "linux"}",
      "-I${storeHeader.parent}", "-L${sharedStoreDirectory.get().asFile}", "-lmhkv", "-lpthread",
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

kotlin {
  targets.withType<KotlinNativeTarget>().all { linkStore() }
}

tasks.named<ProcessResources>("jvmProcessResources") {
  into("io/github/mhayes853/mhkv/native/${Host.platform}") {
    from(buildJniLibrary)
    from(buildSharedStore) { include("*.${Host.libraryExtension}") }
  }
}

tasks.withType<Test>().configureEach {
  systemProperty("mhkv.header", storeHeader.path)
  inputs.file(storeHeader)
  // The files that the interop tests share with Swift's are not inputs that Gradle knows of.
  val interopDirectory = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
  outputs.upToDateWhen { !interopDirectory.isPresent }
}
