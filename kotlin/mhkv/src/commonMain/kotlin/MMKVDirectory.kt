package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.raw
import io.github.mhayes853.mhkv.raw.readBytes
import io.github.mhayes853.mhkv.raw.toCString

/**
 * A directory that stores keep their files in.
 *
 * Its functions work on the stores in it without opening them. A store that is open in this process
 * cannot be removed or restored over, and stays open until [MMKVStore.close].
 *
 * @property path The directory's path. The directory is created when a store is opened in it.
 */
public class MMKVDirectory(public val path: String) {
  override fun equals(other: Any?): Boolean = other is MMKVDirectory && this.path == other.path

  override fun hashCode(): Int = this.path.hashCode()

  override fun toString(): String = this.path

  /** Whether there is a store named [id], which there is once it has been opened. */
  public fun containsStore(id: String): Boolean =
    raw.mhkv_directory_contains_store(this.path.toCString(), id.toCString())

  /** Whether the store named [id] has files whose contents match their checksum. */
  public fun isStoreValid(id: String): Boolean =
    raw.mhkv_directory_is_store_valid(this.path.toCString(), id.toCString())

  /**
   * Deletes the files of the store named [id].
   *
   * @return Whether there were any.
   * @throws MMKVException If the store is open in this process.
   */
  public fun removeStore(id: String): Boolean =
    booleanOut { raw.mhkv_directory_remove_store(this.path.toCString(), id.toCString(), it) }

  /**
   * Deletes the files of every store.
   *
   * @return The number of stores removed.
   * @throws MMKVException If some stores are open in this process, once the others are removed.
   */
  public fun removeAllStores(): Int =
    countOut { raw.mhkv_directory_remove_all_stores(this.path.toCString(), it) }

  /**
   * Copies the files of the store named [id] into the directory [to], replacing a copy already
   * there.
   *
   * @return Whether there was a store to back up.
   */
  public fun backUpStore(id: String, to: MMKVDirectory): Boolean = booleanOut {
    raw.mhkv_directory_back_up_store(this.path.toCString(), id.toCString(), to.path.toCString(), it)
  }

  /**
   * Copies every store into the directory [to].
   *
   * @return The number of stores backed up.
   */
  public fun backUpAllStores(to: MMKVDirectory): Int = countOut {
    raw.mhkv_directory_back_up_all_stores(this.path.toCString(), to.path.toCString(), it)
  }

  /**
   * Overwrites the store named [id] with its copy in the directory [from].
   *
   * @return Whether there was a copy to restore.
   */
  public fun restoreStore(id: String, from: MMKVDirectory): Boolean = booleanOut {
    raw.mhkv_directory_restore_store(
      this.path.toCString(), id.toCString(), from.path.toCString(), it
    )
  }

  /**
   * Overwrites the stores with their copies in the directory [from].
   *
   * @return The number of stores restored.
   */
  public fun restoreAllStores(from: MMKVDirectory): Int = countOut {
    raw.mhkv_directory_restore_all_stores(this.path.toCString(), from.path.toCString(), it)
  }

  public companion object {
    /**
     * A new directory inside the system's temporary directory. Every call returns a different one,
     * and nothing removes it but the system.
     */
    public fun temporary(): MMKVDirectory {
      val configuration = raw.mhkv_configuration_create_temporary()
      val path = readBytes { buffer, outLength ->
        raw.mhkv_configuration_directory(configuration, buffer, outLength)
        // The path is only copied with room for its terminator, which its length leaves out.
        outLength[0] += 1
        true
      }
      raw.mhkv_configuration_destroy(configuration)
      return MMKVDirectory(path!!.decodeToString(0, path.size - 1))
    }

    /**
     * The directory react-native-mmkv keeps its stores in on Android, unless its `path` option says
     * otherwise.
     *
     * @param filesDirectory The path of the app's `Context.getFilesDir()`.
     */
    public fun reactNative(filesDirectory: String): MMKVDirectory =
      MMKVDirectory(filesDirectory.removeSuffix("/") + "/mmkv")
  }
}

/** Calls a function that reports a status and a boolean, and returns the boolean. */
internal inline fun booleanOut(call: (BooleanArray) -> Int): Boolean {
  val out = BooleanArray(1)
  call(out).throwUnlessOk()
  return out[0]
}

private inline fun countOut(call: (LongArray) -> Int): Int {
  val out = LongArray(1)
  call(out).throwUnlessOk()
  return out[0].toInt()
}
