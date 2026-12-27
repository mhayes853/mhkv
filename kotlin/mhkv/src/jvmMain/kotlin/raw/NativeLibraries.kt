package io.github.mhayes853.mhkv.raw

import java.io.File
import java.nio.file.Files

/**
 * Loads `libmhkv`, and the library that joins it to the JVM.
 *
 * Both are resources of this package's jar, and the operating system only loads files, so they are
 * copied into a temporary directory first. The system property `mhkv.library.path` names a
 * directory that holds them already, for a program that cannot write or run files there.
 */
internal fun loadNativeLibraries() {
  val installed = System.getProperty("mhkv.library.path")
  if (installed != null) {
    libraryNames().forEach { System.load(File(installed, it).absolutePath) }
  } else {
    loadCopies()
  }
}

/** The second library links the first, which the system then finds already loaded. */
private fun libraryNames(): List<String> =
  listOf(System.mapLibraryName("mhkv"), System.mapLibraryName("mhkv_jni"))

private fun loadCopies() {
  val directory = Files.createTempDirectory("mhkv").toFile()
  // Files are deleted in the reverse of the order they are registered in, so the directory is
  // empty by the time its turn comes.
  directory.deleteOnExit()
  for (name in libraryNames()) {
    val file = File(directory, name)
    file.deleteOnExit()
    openLibrary(name).use { source -> file.outputStream().use { source.copyTo(it) } }
    System.load(file.absolutePath)
  }
}

private fun openLibrary(name: String) =
  JniLibrary::class.java.getResourceAsStream("/$RESOURCES/${platform()}/$name")
    ?: throw UnsatisfiedLinkError("This build of mhkv has no library for ${platform()}.")

private const val RESOURCES = "io/github/mhayes853/mhkv/native"

/** The operating system and the processor, in the names that `build.gradle.kts` gives them. */
private fun platform(): String {
  val system = System.getProperty("os.name").lowercase()
  val processor = System.getProperty("os.arch").lowercase()
  val systemName = if (system.startsWith("mac")) "macos" else system
  val processorName = PROCESSOR_NAMES[processor] ?: processor
  return "$systemName-$processorName"
}

private val PROCESSOR_NAMES = mapOf("amd64" to "x64", "x86_64" to "x64", "aarch64" to "arm64")
