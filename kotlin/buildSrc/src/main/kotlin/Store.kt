import java.io.File
import org.gradle.api.Project
import org.gradle.api.Task
import org.gradle.api.file.Directory
import org.gradle.api.provider.Provider
import org.gradle.api.tasks.Copy
import org.gradle.api.tasks.Exec
import org.gradle.api.tasks.TaskProvider
import org.gradle.kotlin.dsl.register

private val Project.repository: File get() = this.rootDir.parentFile

/** `mhkv.h`. */
val Project.storeHeader: File get() = this.repository.resolve("swift/Sources/CMHKV/include/mhkv.h")

/** The C compiler. */
val Project.compiler: String get() = this.providers.environmentVariable("CC").getOrElse("cc")

/**
 * Registers a task that puts the store's library [fileName] into [directory].
 *
 * Every binding ships the library that `Scripts/build-c-library.sh` builds. Setting `MHKV_LIB_DIR` to
 * a directory that holds what that script built builds without Swift.
 *
 * @param options What the script needs to build that library.
 */
fun Project.registerStoreLibrary(
  name: String, directory: Provider<Directory>, fileName: String, vararg options: String
): TaskProvider<out Task> {
  val prebuiltLibraries = this.providers.environmentVariable("MHKV_LIB_DIR").orNull
  if (prebuiltLibraries != null) {
    return this.tasks.register<Copy>(name) {
      from(prebuiltLibraries) { include(fileName) }
      into(directory)
    }
  }
  val script = this.repository.resolve("Scripts/build-c-library.sh")
  return this.tasks.register<Exec>(name) {
    inputs.dir(repository.resolve("swift/Sources"))
    inputs.files(repository.resolve("Package.swift"), script)
    outputs.dir(directory)
    commandLine(script.path, *options, "--output", directory.get().asFile.path)
  }
}
