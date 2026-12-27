import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.plugin.mpp.KotlinNativeTarget

plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

// The machine that builds, in the names that `NativeLibraries.kt` gives platforms.
val isMac = System.getProperty("os.name").startsWith("Mac")
val processor = if (System.getProperty("os.arch") in listOf("aarch64", "arm64")) "arm64" else "x64"
val platform = (if (isMac) "macos" else "linux") + "-$processor"
val libraryExtension = if (isMac) "dylib" else "so"

// The store
//
// Every binding ships the library that `Scripts/build-c-library.sh` builds. Setting `MHKV_LIB_DIR`
// to a directory that holds the header and both libraries builds without Swift.

val repository = rootDir.parentFile
val prebuiltLibraries = providers.environmentVariable("MHKV_LIB_DIR").orNull?.let(::File)
val header = repository.resolve("swift/Sources/CMHKV/include/mhkv.h")
val storeLibraries = layout.buildDirectory.dir("mhkv")

fun registerStoreLibrary(name: String, fileName: String, vararg options: String) =
  if (prebuiltLibraries != null) {
    tasks.register<Copy>(name) {
      from(prebuiltLibraries) { include(fileName) }
      into(storeLibraries)
    }
  } else {
    tasks.register<Exec>(name) {
      inputs.dir(repository.resolve("swift/Sources"))
      inputs.files(
        repository.resolve("Package.swift"), repository.resolve("Scripts/build-c-library.sh")
      )
      outputs.file(storeLibraries.map { it.file(fileName) })
      commandLine(
        repository.resolve("Scripts/build-c-library.sh").path,
        *options, "--output", storeLibraries.get().asFile.path
      )
    }
  }

val buildStaticStore = registerStoreLibrary("buildStaticStore", "libmhkv.a", "--static")
val buildSharedStore = registerStoreLibrary("buildSharedStore", "libmhkv.$libraryExtension")
// Both run `swift build` in the same directory, and write a copy of the same header.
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
    "sh", "-ec", "\"\${CC:-cc}\" -O2 -fPIC -c \"$1\" -o \"$2\" && ar rcs \"$3\" \"$2\"",
    "sh", source.path, objectFile.path, library.path
  )
}

fun registerDefinition(target: KotlinNativeTarget) =
  tasks.register("${target.name}Definition") {
    description = "Writes the definition file that cinterop reads the header with."
    val definition = layout.buildDirectory.file("cinterop/${target.name}/mhkv.def")
    val isLinux = target.konanTarget.family.name == "LINUX"
    val headerFile = header
    val staticLibraries =
      listOf("libmhkv.a") + if (isLinux) listOf("libmhkv_compatibility.a") else emptyList()
    val libraryPaths =
      listOf(storeLibraries.get().asFile.path) +
        if (isLinux) listOf(compatibilityLibrary.get().asFile.parent) else emptyList()
    inputs.file(headerFile)
    outputs.file(definition)
    doLast {
      // Cinterop passes a `const char *` as a `String`, unless it is told not to by name. The raw
      // layer passes the bytes that the header asks for.
      val functions =
        Regex("""\b(mhkv_\w+)\(""").findAll(headerFile.readText()).map { it.groupValues[1] }.toSortedSet()
      definition.get().asFile.writeText(
        """
        headers = mhkv.h
        headerFilter = mhkv.h
        noStringConversion = ${functions.joinToString(" ")}
        staticLibraries = ${staticLibraries.joinToString(" ")}
        libraryPaths = ${libraryPaths.joinToString(" ")}
        linkerOpts.osx = -L/usr/lib/swift -lz
        """.trimIndent() + "\n"
      )
    }
  }

fun KotlinNativeTarget.linkStore() {
  compilations["test"].cinterops.create("environment") {
    definitionFile.set(file("src/nativeTest/cinterop/environment.def"))
  }
  val definition = registerDefinition(this)
  compilations["main"].cinterops.create("mhkv") {
    definitionFile.set(layout.buildDirectory.file("cinterop/${this@linkStore.name}/mhkv.def"))
    packageName = "cmhkv"
    includeDirs(header.parentFile)
    tasks.named(interopProcessingTaskName) {
      dependsOn(definition, buildStaticStore)
      if (konanTarget.family.name == "LINUX") dependsOn(buildCompatibility)
      // The klib holds these, and cinterop does not track what a definition names.
      inputs.files(buildStaticStore, compatibilityLibrary)
    }
  }
}

// The JVM

val jniLibrary = layout.buildDirectory.file("jni/libmhkv_jni.$libraryExtension")

val buildJniLibrary = tasks.register<Exec>("buildJniLibrary") {
  description = "Builds the library that joins the store to the JVM."
  dependsOn(buildSharedStore)
  val source = file("src/jvmMain/c/jni.c")
  val javaHome = File(System.getProperty("java.home"))
  inputs.files(source, header)
  inputs.files(buildSharedStore)
  outputs.file(jniLibrary)
  commandLine(
    listOf(
      "sh", "-ec", "exec \"\${CC:-cc}\" \"$@\"", "sh", "-std=c11", "-O2", "-Wall", "-Wextra",
      "-Werror", "-fPIC", "-fvisibility=hidden", "-shared", source.path,
      "-I$javaHome/include", "-I$javaHome/include/${if (isMac) "darwin" else "linux"}",
      "-I${header.parent}", "-L${storeLibraries.get().asFile}", "-lmhkv", "-lpthread",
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
  explicitApi()

  compilerOptions { allWarningsAsErrors.set(true) }

  jvm {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_11) }
  }
  linuxX64 { linkStore() }
  macosArm64 { linkStore() }

  sourceSets {
    commonTest.dependencies { implementation(kotlin("test")) }
  }
}

tasks.named<ProcessResources>("jvmProcessResources") {
  into("io/github/mhayes853/mhkv/native/$platform") {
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
