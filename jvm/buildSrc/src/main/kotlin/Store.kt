import java.io.File
import org.gradle.api.Project
import org.gradle.api.file.FileCollection

val Project.repository: File get() = this.rootDir.parentFile

/** The directory of the repository that a module is in, which is `java`, `kotlin`, or `jvm` for both. */
val Project.binding: String get() = this.projectDir.parentFile.name

/** `mhkv.h`. */
val Project.storeHeader: File get() = this.repository.resolve("swift/Sources/CMHKV/include/mhkv.h")

/** The C compiler. */
val Project.compiler: String get() = this.providers.environmentVariable("CC").getOrElse("cc")

private val Project.prebuiltStore: String?
  get() = this.providers.environmentVariable("MHKV_LIB_DIR").orNull

/**
 * The directory that holds the store as a shared and as a static library.
 *
 * Setting `MHKV_LIB_DIR` to a directory that holds both builds without Swift.
 */
val Project.storeDirectory: File
  get() = this.rootProject.file(this.prebuiltStore ?: this.rootProject.layout.buildDirectory.dir("store"))

/** The shared library, which the JVM loads. */
val Project.sharedStore: FileCollection
  get() = this.storeLibrary(System.mapLibraryName("mhkv"), ":buildSharedStore")

/** The static library, which Kotlin/Native links. */
val Project.staticStore: FileCollection get() = this.storeLibrary("libmhkv.a", ":buildStaticStore")

private fun Project.storeLibrary(name: String, task: String): FileCollection {
  val library = this.files(this.storeDirectory.resolve(name))
  return if (this.prebuiltStore == null) library.builtBy(task) else library
}
