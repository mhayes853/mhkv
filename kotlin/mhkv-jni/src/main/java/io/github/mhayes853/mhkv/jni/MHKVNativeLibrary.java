package io.github.mhayes853.mhkv.jni;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.ObjIntConsumer;

/**
 * The functions of {@code mhkv.h}, under their own names, for the bindings that run on the JVM to be
 * written against. It is not for the users of a binding, and can change in any version.
 *
 * <p>The header is the contract, and defines what each function does. {@code jni.c} implements them
 * all. Java has no pointers, so the header's types become these:
 *
 * <ul>
 *   <li>A handle is its address, and NULL is zero.
 *   <li>A string that is passed in is its UTF-8 and a terminator.
 *   <li>Bytes and packed lists that are passed in are one array, which holds the pointer and the size.
 *   <li>A buffer is an array, whose size is its capacity.
 *   <li>An {@code out_} parameter is an array of one element.
 *   <li>Unsigned integers, {@code size_t}, {@code mhkv_expiry} and {@code mhkv_external_changes} are
 *       the signed type with the same bits.
 * </ul>
 *
 * <p>An array or a callback can be {@code null} where the header lets it be NULL.
 *
 * <p>The functions belong to an object, so that a binding can extend this to implement an interface
 * of its own. The object has no state.
 */
public class MHKVNativeLibrary {
  /** The second library links the first, which the system then finds already loaded. */
  private static final List<String> LIBRARY_NAMES =
    List.of(System.mapLibraryName("mhkv"), System.mapLibraryName("mhkv_jni"));

  private static final String RESOURCES = "/io/github/mhayes853/mhkv/native/";

  private static final Map<String, String> PROCESSOR_NAMES =
    Map.of("amd64", "x64", "x86_64", "x64", "aarch64", "arm64");

  static {
    String installed = System.getProperty("mhkv.library.path");
    File directory = installed == null ? copyLibraries() : new File(installed);
    for (String name : LIBRARY_NAMES) System.load(new File(directory, name).getAbsolutePath());
  }

  // Version
  public final native int mhkv_abi_version();

  // Status
  public final native String mhkv_status_message(int status);

  // Expiry
  public final native long mhkv_expiry_never();
  public final native long mhkv_expiry_after(double seconds);
  public final native long mhkv_expiry_at(double secondsSince1970);

  // External changes
  public final native long mhkv_external_changes_notifications_only();
  public final native long mhkv_external_changes_polling(
    double intervalSeconds, boolean notifications
  );
  public final native long mhkv_external_changes_manual();

  // Configuration
  public final native long mhkv_configuration_create(byte[] directory, int mode);
  public final native long mhkv_configuration_create_temporary();
  public final native void mhkv_configuration_destroy(long configuration);
  public final native void mhkv_configuration_set_id(long configuration, byte[] id);
  public final native void mhkv_configuration_set_directory(long configuration, byte[] directory);
  public final native void mhkv_configuration_directory(
    long configuration, byte[] buffer, long[] outLength
  );
  public final native void mhkv_configuration_set_mode(long configuration, int mode);
  public final native void mhkv_configuration_set_read_only(long configuration, boolean readOnly);
  public final native void mhkv_configuration_set_encryption(
    long configuration, int encryption, byte[] key
  );
  public final native void mhkv_configuration_set_expected_capacity(long configuration, long bytes);
  public final native void mhkv_configuration_set_opportunistic_compaction(
    long configuration, double idleSeconds
  );
  public final native void mhkv_configuration_set_recovery(long configuration, int recovery);
  public final native void mhkv_configuration_set_file_protection(
    long configuration, int protection
  );
  public final native void mhkv_configuration_set_compare_before_set(
    long configuration, boolean enabled
  );
  public final native void mhkv_configuration_set_item_size_limit(long configuration, long bytes);
  public final native void mhkv_configuration_set_default_expiry(long configuration, long expiry);
  public final native void mhkv_configuration_set_external_changes(
    long configuration, long externalChanges
  );

  // Stores
  public final native int mhkv_store_open(long configuration, long[] outStore);
  public final native void mhkv_store_destroy(long store);

  // Writes
  public final native boolean mhkv_store_set_bool(
    long store, byte[] key, boolean value, long expiry
  );
  public final native boolean mhkv_store_set_int32(long store, byte[] key, int value, long expiry);
  public final native boolean mhkv_store_set_uint32(long store, byte[] key, int value, long expiry);
  public final native boolean mhkv_store_set_int64(long store, byte[] key, long value, long expiry);
  public final native boolean mhkv_store_set_uint64(
    long store, byte[] key, long value, long expiry
  );
  public final native boolean mhkv_store_set_float(
    long store, byte[] key, float value, long expiry
  );
  public final native boolean mhkv_store_set_double(
    long store, byte[] key, double value, long expiry
  );
  public final native boolean mhkv_store_set_string(
    long store, byte[] key, byte[] value, long expiry
  );
  public final native boolean mhkv_store_set_bytes(
    long store, byte[] key, byte[] bytes, long expiry
  );
  public final native boolean mhkv_store_set_strings(
    long store, byte[] key, byte[] values, long expiry
  );

  // Reads
  public final native boolean mhkv_store_get_bool(long store, byte[] key, boolean[] outValue);
  public final native boolean mhkv_store_get_int32(long store, byte[] key, int[] outValue);
  public final native boolean mhkv_store_get_uint32(long store, byte[] key, int[] outValue);
  public final native boolean mhkv_store_get_int64(long store, byte[] key, long[] outValue);
  public final native boolean mhkv_store_get_uint64(long store, byte[] key, long[] outValue);
  public final native boolean mhkv_store_get_float(long store, byte[] key, float[] outValue);
  public final native boolean mhkv_store_get_double(long store, byte[] key, double[] outValue);
  public final native boolean mhkv_store_value_size(long store, byte[] key, long[] outSize);
  public final native boolean mhkv_store_get_string(
    long store, byte[] key, byte[] buffer, long[] outLength
  );
  public final native boolean mhkv_store_get_bytes(
    long store, byte[] key, byte[] buffer, long[] outCount
  );
  public final native boolean mhkv_store_get_strings(
    long store, byte[] key, byte[] buffer, long[] outSize, long[] outCount
  );

  // Keys
  public final native boolean mhkv_store_contains(long store, byte[] key);
  public final native long mhkv_store_count(long store);
  public final native void mhkv_store_keys(
    long store, byte[] buffer, long[] outSize, long[] outCount
  );
  public final native void mhkv_store_keys_under(
    long store, byte[] prefix, byte[] separator, byte[] buffer, long[] outSize, long[] outCount
  );

  // Removal
  public final native boolean mhkv_store_remove(long store, byte[] key);
  public final native void mhkv_store_remove_many(long store, byte[] keys);
  public final native void mhkv_store_remove_under(long store, byte[] prefix, byte[] separator);
  public final native void mhkv_store_remove_all(long store, boolean keepingCapacity);
  public final native long mhkv_store_import_all(long store, long source);

  // Exclusive access
  public final native void mhkv_store_with_exclusive_lock(long store, Runnable body);
  public final native boolean mhkv_store_lock_exclusive(long store);
  public final native boolean mhkv_store_unlock_exclusive(long store);

  // Changes
  public final native boolean mhkv_change_batch_has_change_candidate(long batch, byte[] key);
  public final native boolean mhkv_change_batch_has_change_candidates_under(
    long batch, byte[] prefix, byte[] separator
  );
  public final native void mhkv_subscription_cancel(long subscription);
  public final native long mhkv_store_subscribe(long store, ChangeCallback onChange);
  public final native long mhkv_store_subscribe_key(
    long store, byte[] key, ChangeCallback onChange
  );
  public final native long mhkv_store_subscribe_under(
    long store, byte[] prefix, byte[] separator, ChangeCallback onChange
  );
  public final native void mhkv_store_check_for_external_changes(long store);

  // Suspension
  public final native boolean mhkv_store_is_suspended(long store);
  public final native void mhkv_store_suspend(long store);
  public final native void mhkv_store_resume(long store);

  // Closing
  public final native boolean mhkv_store_is_closed(long store);
  public final native void mhkv_store_close(long store);

  // Maintenance
  public final native long mhkv_store_byte_size(long store);
  public final native long mhkv_store_used_byte_size(long store);
  public final native void mhkv_store_trim(long store);
  public final native void mhkv_store_release_memory(long store);
  public final native int mhkv_store_sync(long store);
  public final native boolean mhkv_store_is_expiry_enabled(long store);
  public final native int mhkv_store_disable_expiry(long store);
  public final native int mhkv_store_rekey(long store, int encryption, byte[] key);
  public final native int mhkv_store_back_up(long store, byte[] backup);
  public final native int mhkv_store_restore(long store, byte[] backup, boolean[] outRestored);

  // Directories
  public final native boolean mhkv_directory_contains_store(byte[] directory, byte[] id);
  public final native boolean mhkv_directory_is_store_valid(byte[] directory, byte[] id);
  public final native int mhkv_directory_remove_store(
    byte[] directory, byte[] id, boolean[] outRemoved
  );
  public final native int mhkv_directory_remove_all_stores(byte[] directory, long[] outCount);
  public final native int mhkv_directory_back_up_store(
    byte[] directory, byte[] id, byte[] backup, boolean[] outBackedUp
  );
  public final native int mhkv_directory_back_up_all_stores(
    byte[] directory, byte[] backup, long[] outCount
  );
  public final native int mhkv_directory_restore_store(
    byte[] directory, byte[] id, byte[] backup, boolean[] outRestored
  );
  public final native int mhkv_directory_restore_all_stores(
    byte[] directory, byte[] backup, long[] outCount
  );

  // Logging
  public final native int mhkv_log_minimum_level();
  public final native void mhkv_log_set_minimum_level(int level);
  public final native void mhkv_log_set_handler(LogCallback handler);

  // Integrity failures
  public final native long mhkv_subscribe_to_integrity_failures(
    ObjIntConsumer<byte[]> onFailure
  );

  private static File copyLibraries() {
    try {
      File directory = Files.createTempDirectory("mhkv").toFile();
      // Files are deleted in the reverse of the order they are registered in, so the directory is
      // empty by the time its turn comes.
      directory.deleteOnExit();
      for (String name : LIBRARY_NAMES) {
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
      MHKVNativeLibrary.class.getResourceAsStream(RESOURCES + platform + "/" + name);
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
