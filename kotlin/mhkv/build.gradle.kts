import org.jetbrains.kotlin.gradle.plugin.mpp.KotlinNativeTarget

plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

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
  val functions = Regex("""\bmhkv_\w+(?=\()""").findAll(storeHeader.readText()).map { it.value }.toSet()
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
    includeDirs(storeHeader.parentFile)
    // Cinterop does not track what a definition names.
    tasks.named(interopProcessingTaskName) {
      inputs.files(staticStore)
      if (!Host.isMac) inputs.files(buildCompatibility)
    }
  }
}

kotlin {
  sourceSets {
    jvmMain.dependencies { implementation(project(":mhkv-jni")) }
  }
}

tasks.withType<Test>().configureEach {
  systemProperty("mhkv.header", storeHeader.path)
  inputs.file(storeHeader)
}

// The files that the interop tests share with Swift's are not inputs that Gradle knows of. The tests
// of Kotlin/Native are not a `Test`.
tasks.withType<AbstractTestTask>().configureEach {
  val interopDirectory = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
  outputs.upToDateWhen { !interopDirectory.isPresent }
}
