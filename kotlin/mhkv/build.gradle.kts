import org.jetbrains.kotlin.gradle.plugin.mpp.KotlinNativeTarget

plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

val storeDirectory = layout.buildDirectory.dir("store")

val buildStore = registerStoreLibrary("buildStore", storeDirectory, "libmhkv.a", "--static")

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
  put(buildStore, storeDirectory.get().file("libmhkv.a").asFile)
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

kotlin {
  targets.withType<KotlinNativeTarget>().all { linkStore() }

  sourceSets {
    jvmMain.dependencies { implementation(project(":mhkv-jni")) }
  }
}

tasks.withType<Test>().configureEach {
  systemProperty("mhkv.header", storeHeader.path)
  inputs.file(storeHeader)
  // The files that the interop tests share with Swift's are not inputs that Gradle knows of.
  val interopDirectory = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
  outputs.upToDateWhen { !interopDirectory.isPresent }
}
