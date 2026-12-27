import org.jetbrains.kotlin.gradle.plugin.mpp.KotlinNativeTarget

plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

val hostPlatform = rootProject.extra["hostPlatform"] as String
val isMac = hostPlatform.startsWith("macos")
val libraryExtension = if (isMac) "dylib" else "so"
val compiler = providers.environmentVariable("CC").getOrElse("cc")

// The store
//
// Every binding ships the library that `Scripts/build-c-library.sh` builds. Setting `MHKV_LIB_DIR`
// to a directory that holds both libraries builds without Swift.

val repository = rootDir.parentFile
val prebuiltLibraries = providers.environmentVariable("MHKV_LIB_DIR").orNull?.let(::File)
val header = repository.resolve("swift/Sources/CMHKV/include/mhkv.h")
// They are in directories of their own, because one task may not read a directory that another writes.
val staticStoreDirectory = layout.buildDirectory.dir("store/static")
val sharedStoreDirectory = layout.buildDirectory.dir("store/shared")

fun registerStoreLibrary(
  name: String, directory: Provider<Directory>, fileName: String, vararg options: String
) =
  if (prebuiltLibraries != null) {
    tasks.register<Copy>(name) {
      from(prebuiltLibraries) { include(fileName) }
      into(directory)
    }
  } else {
    tasks.register<Exec>(name) {
      inputs.dir(repository.resolve("swift/Sources"))
      inputs.files(
        repository.resolve("Package.swift"), repository.resolve("Scripts/build-c-library.sh")
      )
      outputs.dir(directory)
      commandLine(
        repository.resolve("Scripts/build-c-library.sh").path,
        *options, "--output", directory.get().asFile.path
      )
    }
  }

val buildStaticStore =
  registerStoreLibrary("buildStaticStore", staticStoreDirectory, "libmhkv.a", "--static")
val buildSharedStore =
  registerStoreLibrary("buildSharedStore", sharedStoreDirectory, "libmhkv.$libraryExtension")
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
  if (!isMac) put(buildCompatibility, compatibilityLibrary.get().asFile)
}

val definition = layout.buildDirectory.file("cinterop/mhkv.def")

val writeDefinition = tasks.register("writeDefinition") {
  description = "Writes the definition file that cinterop reads the header with."
  val definitionFile = definition
  val headerFile = header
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
      linkerOpts.osx = -L/usr/lib/swift -lz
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
    includeDirs(header.parentFile)
    tasks.named(interopProcessingTaskName) {
      dependsOn(writeDefinition)
      // Cinterop does not track what a definition names.
      inputs.files(staticLibraries.keys)
    }
  }
}

// The JVM

val jniLibrary = layout.buildDirectory.file("jni/libmhkv_jni.$libraryExtension")

val buildJniLibrary = tasks.register<Exec>("buildJniLibrary") {
  description = "Builds the library that joins the store to the JVM."
  val source = file("src/jvmMain/c/jni.c")
  val javaHome = File(System.getProperty("java.home"))
  inputs.files(source, header)
  inputs.files(buildSharedStore)
  outputs.file(jniLibrary)
  commandLine(
    listOf(
      compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-fPIC",
      "-fvisibility=hidden", "-shared", source.path,
      "-I$javaHome/include", "-I$javaHome/include/${if (isMac) "darwin" else "linux"}",
      "-I${header.parent}", "-L${sharedStoreDirectory.get().asFile}", "-lmhkv", "-lpthread",
      "-o", jniLibrary.get().asFile.path
    ) +
      // Finds the store beside it.
      if (isMac) {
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
  into("io/github/mhayes853/mhkv/native/$hostPlatform") {
    from(buildJniLibrary)
    from(buildSharedStore) { include("*.$libraryExtension") }
  }
}

tasks.withType<Test>().configureEach {
  systemProperty("mhkv.header", header.path)
  inputs.file(header)
  // The files that the interop tests share with Swift's are not inputs that Gradle knows of.
  val interopDirectory = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
  outputs.upToDateWhen { !interopDirectory.isPresent }
}
