package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.MHKV_OK
import io.github.mhayes853.mhkv.raw.raw

/**
 * An operation on a store or a directory that failed.
 *
 * Writes do not throw this. They return whether the store took the value.
 */
public class MMKVException internal constructor(
  /** The number the library reported. */
  public val code: Int
) : RuntimeException(raw.mhkv_status_message(code)) {
  /**
   * Why the operation failed. It is [Status.UnknownError] for a [code] that a later version of the
   * library reports and this version has no name for.
   */
  public val status: Status = Status.entries.find { it.code == this.code } ?: Status.UnknownError

  /** Why an operation failed. */
  public enum class Status(internal val code: Int) {
    /**
     * The store could not be opened, for example because its identifier is empty, or because it is
     * open already with another `isReadOnly`.
     */
    OpenFailed(1),

    /** The encryption key is empty, or longer than its cipher allows. */
    InvalidEncryptionKey(2),

    /** The store could not be re-encrypted, for example because it is read-only. */
    RekeyFailed(3),

    /** The store is open in this process, so its files cannot be removed or replaced. */
    StoreIsOpen(4),

    /** Some stores are open in this process, and were left alone while the others were dealt with. */
    StoresAreOpen(5),

    /** The directory exists, but its contents cannot be listed. */
    DirectoryUnreadable(6),

    /** The store is suspended. Try again once it is resumed. */
    StoreIsSuspended(7),

    /** An option of the configuration is not one the store can have, such as an interval of zero. */
    InvalidArgument(8),

    /** The store's files could not be copied into the backup directory. */
    BackupFailed(9),

    /** The store could not be overwritten with its copy in the backup directory. */
    RestoreFailed(10),

    /** Some stores could not be copied into the backup directory. The others were. */
    StoresNotBackedUp(11),

    /** Some stores could not be overwritten with their copies in the backup directory. The others were. */
    StoresNotRestored(12),

    /** The store's copy in the backup directory is damaged, so nothing was restored from it. */
    BackupInvalid(13),

    /** The backup directory is the directory the stores are in. */
    BackupIsStoreDirectory(14),

    /** The store did not accept a write. */
    WriteFailed(15),

    /** The app group has no container this process can reach. */
    AppGroupContainerUnavailable(16),

    /** The store's file could not be rewritten without its expiries, for example because it is read-only. */
    DisableExpiryFailed(17),

    /** The operation failed in a way that has no other status. */
    UnknownError(18),

    /** The store is closed. Open it again to use it. */
    StoreIsClosed(19),

    /** The store was written with another encryption key than the one it was opened with. */
    WrongEncryptionKey(20),

    /** The store could not confirm that its contents reached the disk. */
    SyncFailed(21)
  }
}

/** Throws an [MMKVException] unless the status is that of success. */
internal fun Int.throwUnlessOk() {
  if (this != MHKV_OK) throw MMKVException(this)
}
