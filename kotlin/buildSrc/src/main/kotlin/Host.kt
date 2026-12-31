/** The machine that builds, which is the only one that this builds libraries for. */
object Host {
  val isMac: Boolean = System.getProperty("os.name").startsWith("Mac")

  /** The operating system and the processor, in the names that `MHKVNativeLibrary.java` gives them. */
  val platform: String = run {
    val system = if (isMac) "macos" else "linux"
    val processor = if (System.getProperty("os.arch") in listOf("aarch64", "arm64")) "arm64" else "x64"
    "$system-$processor"
  }

  /** The extension of a shared library. */
  val libraryExtension: String = if (isMac) "dylib" else "so"
}
