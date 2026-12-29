package io.github.mhayes853.mhkv.jni;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Loads {@code libmhkv}, and the library that joins it to the JVM.
 *
 * <p>Both are resources of this package's jar, and the operating system only loads files, so they are
 * copied into a temporary directory first. The system property {@code mhkv.library.path} names a
 * directory that holds them already, for a program that cannot write or run files there.
 */
final class NativeLibraries {
  /** The second library links the first, which the system then finds already loaded. */
  private static final List<String> NAMES =
    List.of(System.mapLibraryName("mhkv"), System.mapLibraryName("mhkv_jni"));

  private static final String RESOURCES = "/io/github/mhayes853/mhkv/native/";

  private static final Map<String, String> PROCESSOR_NAMES =
    Map.of("amd64", "x64", "x86_64", "x64", "aarch64", "arm64");

  private NativeLibraries() {}

  static void load() {
    String installed = System.getProperty("mhkv.library.path");
    File directory = installed == null ? copyLibraries() : new File(installed);
    for (String name : NAMES) System.load(new File(directory, name).getAbsolutePath());
  }

  private static File copyLibraries() {
    try {
      File directory = Files.createTempDirectory("mhkv").toFile();
      // Files are deleted in the reverse of the order they are registered in, so the directory is
      // empty by the time its turn comes.
      directory.deleteOnExit();
      for (String name : NAMES) {
        File file = new File(directory, name);
        file.deleteOnExit();
        try (InputStream source = openLibrary(name)) {
          Files.copy(source, file.toPath());
        }
      }
      return directory;
    } catch (IOException error) {
      throw new UncheckedIOException(error);
    }
  }

  private static InputStream openLibrary(String name) {
    String platform = platform();
    InputStream source =
      NativeLibraries.class.getResourceAsStream(RESOURCES + platform + "/" + name);
    if (source == null) {
      throw new UnsatisfiedLinkError("This build of mhkv has no library for " + platform + ".");
    }
    return source;
  }

  /** The operating system and the processor, in the names that the build's {@code Host} gives them. */
  private static String platform() {
    String system = System.getProperty("os.name").toLowerCase(Locale.ROOT);
    String processor = System.getProperty("os.arch").toLowerCase(Locale.ROOT);
    return (system.startsWith("mac") ? "macos" : system)
      + "-" + PROCESSOR_NAMES.getOrDefault(processor, processor);
  }
}
