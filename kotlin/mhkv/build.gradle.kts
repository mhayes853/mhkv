import org.jetbrains.kotlin.gradle.plugin.mpp.KotlinNativeTarget

plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

val hostPlatform = rootProject.extra["hostPlatform"] as String
val isMac = hostPlatform.startsWith("macos")
val libraryExtension = if (isMac) "dylib" else "so"
val compiler = providers.environmentVariable("CC").getOrElse("cc")
val repository = rootDir.parentFile
val header = repository.resolve("swift/Sources/CMHKV/include/mhkv.h")

// The store, as a shared and as a static library. Every binding ships what this script builds.
// Setting `MHKV_LIB_DIR` to a directory that holds both builds without Swift.
val prebuiltStore = providers.environmentVariable("MHKV_LIB_DIR").orNull
val storeDirectory = file(prebuiltStore ?: layout.buildDirectory.dir("store"))
val store = if (prebuiltStore != null) files(storeDirectory) else files(
  tasks.register<Exec>("buildStore") {
    val script = repository.resolve("Scripts/build-c-library.sh")
    inputs.files(script, repository.resolve("Package.swift"), repository.resolve("swift/Sources"))
    outputs.dir(storeDirectory)
    val build = "'$script' --output '$storeDirectory'"
    commandLine("sh", "-ec", "$build; $build --static")
  }
)

// Kotlin/Native

val compatibilityLibrary = file(layout.buildDirectory.file("compatibility/libcompatibility.a"))

val buildCompatibility = tasks.register<Exec>("buildCompatibility") {
  description = "Builds what the static library needs on Linux that Kotlin/Native does not link."
  val source = file("src/nativeMain/c/compatibility.c")
  inputs.file(source)
  outputs.file(compatibilityLibrary)
  val objectFile = "$compatibilityLibrary.o"
  val compile = "'$compiler' -std=c11 -O2 -fPIC -c '$source' -o '$objectFile'"
  commandLine("sh", "-ec", "$compile; ar rcs '$compatibilityLibrary' '$objectFile'")
}

val writeDefinition = tasks.register<WriteProperties>("writeDefinition") {
  description = "Writes the definition file that cinterop reads the header with."
  destinationFile.set(layout.buildDirectory.file("cinterop/mhkv.def"))
  property("headers", "mhkv.h")
  property("headerFilter", "mhkv.h")
  // Cinterop passes a `const char *` as a `String`, unless it is told not to by name. The raw layer
  // passes the bytes that the header asks for.
  val functions = Regex("""\bmhkv_\w+(?=\()""").findAll(header.readText()).map { it.value }.toSet()
  property("noStringConversion", functions.joinToString(" "))
  property("staticLibraries.osx", "libmhkv.a")
  property("staticLibraries.linux", "libmhkv.a ${compatibilityLibrary.name}")
  property("libraryPaths", "$storeDirectory ${compatibilityLibrary.parent}")
  property("linkerOpts.osx", "-L/usr/lib/swift")
}

kotlin.targets.withType<KotlinNativeTarget>().all {
  compilations["test"].cinterops.create("environment") {
    definitionFile.set(file("src/nativeTest/cinterop/environment.def"))
  }
  compilations["main"].cinterops.create("mhkv") {
    definitionFile.set(writeDefinition.flatMap { it.destinationFile })
    packageName = "cmhkv"
    includeDirs(header.parentFile)
    // Cinterop does not track what a definition names.
    tasks.named(interopProcessingTaskName) {
      inputs.files(store)
      if (!isMac) inputs.files(buildCompatibility)
    }
  }
}

// The JVM

val jniLibrary = layout.buildDirectory.file("jni/libmhkv_jni.$libraryExtension")

val buildJniLibrary = tasks.register<Exec>("buildJniLibrary") {
  description = "Builds the library that joins the store to the JVM."
  val source = file("src/jvmMain/c/jni.c")
  val javaHome = File(System.getProperty("java.home"))
  // The `rpath` has it find the store beside it.
  val systemOptions = if (isMac) listOf(
    "-I$javaHome/include/darwin", "-mmacosx-version-min=13.0",
    "-Wl,-rpath,@loader_path", "-Wl,-install_name,@rpath/libmhkv_jni.dylib"
  ) else listOf("-I$javaHome/include/linux", "-Wl,-rpath,\$ORIGIN", "-Wl,--no-undefined")
  inputs.files(source, header, store)
  outputs.file(jniLibrary)
  commandLine(
    listOf(
      compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-fPIC", "-fvisibility=hidden",
      "-shared", source.path, "-I$javaHome/include", "-I${header.parent}",
      "-L$storeDirectory", "-lmhkv", "-lpthread", "-o", jniLibrary.get().asFile.path
    ) + systemOptions
  )
}

tasks.named<ProcessResources>("jvmProcessResources") {
  into("io/github/mhayes853/mhkv/native/$hostPlatform") {
    from(buildJniLibrary)
    from(store) { include("*.$libraryExtension") }
  }
}

tasks.withType<Test>().configureEach {
  systemProperty("mhkv.header", header.path)
  inputs.file(header)
}

// The files that the interop tests share with Swift's are not inputs that Gradle knows of. The tests
// of Kotlin/Native are not a `Test`.
tasks.withType<AbstractTestTask>().configureEach {
  val interopDirectory = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
  outputs.upToDateWhen { !interopDirectory.isPresent }
}
