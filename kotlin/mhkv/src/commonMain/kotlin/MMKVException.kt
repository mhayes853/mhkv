package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.*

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
    OpenFailed(MHKV_OPEN_FAILED),

    /** The encryption key is empty, or longer than its cipher allows. */
    InvalidEncryptionKey(MHKV_INVALID_ENCRYPTION_KEY),

    /** The store could not be re-encrypted, for example because it is read-only. */
    RekeyFailed(MHKV_REKEY_FAILED),

    /** The store is open in this process, so its files cannot be removed or replaced. */
    StoreIsOpen(MHKV_STORE_IS_OPEN),

    /** Some stores are open in this process, and were left alone while the others were dealt with. */
    StoresAreOpen(MHKV_STORES_ARE_OPEN),

    /** The directory exists, but its contents cannot be listed. */
    DirectoryUnreadable(MHKV_DIRECTORY_UNREADABLE),

    /** The store is suspended. Try again once it is resumed. */
    StoreIsSuspended(MHKV_STORE_IS_SUSPENDED),

    /** An option of the configuration is not one the store can have, such as an interval of zero. */
    InvalidArgument(MHKV_INVALID_ARGUMENT),

    /** The store's files could not be copied into the backup directory. */
    BackupFailed(MHKV_BACKUP_FAILED),

    /** The store could not be overwritten with its copy in the backup directory. */
    RestoreFailed(MHKV_RESTORE_FAILED),

    /** Some stores could not be copied into the backup directory. The others were. */
    StoresNotBackedUp(MHKV_STORES_NOT_BACKED_UP),

    /** Some stores could not be overwritten with their copies in the backup directory. The others were. */
    StoresNotRestored(MHKV_STORES_NOT_RESTORED),

    /** The store's copy in the backup directory is damaged, so nothing was restored from it. */
    BackupInvalid(MHKV_BACKUP_INVALID),

    /** The backup directory is the directory the stores are in. */
    BackupIsStoreDirectory(MHKV_BACKUP_IS_STORE_DIRECTORY),

    /** The store did not accept a write. */
    WriteFailed(MHKV_WRITE_FAILED),

    /** The app group has no container this process can reach. */
    AppGroupContainerUnavailable(MHKV_APP_GROUP_CONTAINER_UNAVAILABLE),

    /** The store's file could not be rewritten without its expiries, for example because it is read-only. */
    DisableExpiryFailed(MHKV_DISABLE_EXPIRY_FAILED),

    /** The operation failed in a way that has no other status. */
    UnknownError(MHKV_UNKNOWN_ERROR),

    /** The store is closed. Open it again to use it. */
    StoreIsClosed(MHKV_STORE_IS_CLOSED),

    /** The store was written with another encryption key than the one it was opened with. */
    WrongEncryptionKey(MHKV_WRONG_ENCRYPTION_KEY),

    /** The store could not confirm that its contents reached the disk. */
    SyncFailed(MHKV_SYNC_FAILED)
  }
}

/** Throws an [MMKVException] unless the status is that of success. */
internal fun Int.throwUnlessOk() {
  if (this != MHKV_OK) throw MMKVException(this)
}
