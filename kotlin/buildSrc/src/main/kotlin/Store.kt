import java.io.File
import org.gradle.api.Project
import org.gradle.api.file.FileCollection

val Project.repository: File get() = this.rootDir.parentFile

/** `mhkv.h`. */
val Project.storeHeader: File get() = this.repository.resolve("swift/Sources/CMHKV/include/mhkv.h")

/** The C compiler. */
val Project.compiler: String get() = this.providers.environmentVariable("CC").getOrElse("cc")

private val Project.prebuiltStore: String?
  get() = this.providers.environmentVariable("MHKV_LIB_DIR").orNull

/**
 * The directory that holds the store as a shared and as a static library.
 *
 * The task `buildStore` puts them there. Setting `MHKV_LIB_DIR` to a directory that holds both builds
 * without Swift.
 */
val Project.storeDirectory: File
  get() = this.rootProject.file(this.prebuiltStore ?: this.rootProject.layout.buildDirectory.dir("store"))

/** [storeDirectory], as an input of the tasks that need what is in it. */
val Project.store: FileCollection
  get() {
    val files = this.files(this.storeDirectory)
    return if (this.prebuiltStore == null) files.builtBy(":buildStore") else files
  }
