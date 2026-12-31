package io.github.mhayes853.mhkv.jni;

/** Numeric constants from mhkv.h for JVM bindings. */
public final class MHKVConstants {
  private MHKVConstants() {}

  public static final int MHKV_ABI_VERSION = 4;
  public static final int MHKV_OK = 0;
  public static final int MHKV_OPEN_FAILED = 1;
  public static final int MHKV_INVALID_ENCRYPTION_KEY = 2;
  public static final int MHKV_REKEY_FAILED = 3;
  public static final int MHKV_STORE_IS_OPEN = 4;
  public static final int MHKV_STORES_ARE_OPEN = 5;
  public static final int MHKV_DIRECTORY_UNREADABLE = 6;
  public static final int MHKV_STORE_IS_SUSPENDED = 7;
  public static final int MHKV_INVALID_ARGUMENT = 8;
  public static final int MHKV_BACKUP_FAILED = 9;
  public static final int MHKV_RESTORE_FAILED = 10;
  public static final int MHKV_STORES_NOT_BACKED_UP = 11;
  public static final int MHKV_STORES_NOT_RESTORED = 12;
  public static final int MHKV_BACKUP_INVALID = 13;
  public static final int MHKV_BACKUP_IS_STORE_DIRECTORY = 14;
  public static final int MHKV_WRITE_FAILED = 15;
  public static final int MHKV_APP_GROUP_CONTAINER_UNAVAILABLE = 16;
  public static final int MHKV_DISABLE_EXPIRY_FAILED = 17;
  public static final int MHKV_UNKNOWN_ERROR = 18;
  public static final int MHKV_STORE_IS_CLOSED = 19;
  public static final int MHKV_WRONG_ENCRYPTION_KEY = 20;
  public static final int MHKV_SYNC_FAILED = 21;
  public static final long MHKV_EXPIRY_DEFAULT = 0L;
  public static final long MHKV_EXTERNAL_CHANGES_DEFAULT = 0L;
  public static final int MHKV_MODE_SINGLE_PROCESS = 0;
  public static final int MHKV_MODE_MULTI_PROCESS = 1;
  public static final int MHKV_ENCRYPTION_NONE = 0;
  public static final int MHKV_ENCRYPTION_AES128 = 1;
  public static final int MHKV_ENCRYPTION_AES256 = 2;
  public static final int MHKV_RECOVERY_DISCARD = 0;
  public static final int MHKV_RECOVERY_RECOVER = 1;
  public static final int MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION = 0;
  public static final int MHKV_FILE_PROTECTION_NONE = 1;
  public static final int MHKV_FILE_PROTECTION_UNCHANGED = 2;
  public static final int MHKV_CHANGE_LOCAL_KEYS = 0;
  public static final int MHKV_CHANGE_EXTERNAL_KEYS = 1;
  public static final int MHKV_CHANGE_WHOLE_STORE = 2;
  public static final int MHKV_WHOLE_STORE_REASON_NONE = -1;
  public static final int MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE = 0;
  public static final int MHKV_WHOLE_STORE_REASON_RESUMED = 1;
  public static final int MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP = 2;
  public static final int MHKV_WHOLE_STORE_REASON_CLOSED = 3;
  public static final int MHKV_LOG_INFO = 1;
  public static final int MHKV_LOG_WARNING = 2;
  public static final int MHKV_LOG_ERROR = 3;
  public static final int MHKV_LOG_NONE = 4;
  public static final int MHKV_INTEGRITY_FAILURE_CHECKSUM = 0;
  public static final int MHKV_INTEGRITY_FAILURE_FILE_LENGTH = 1;
  public static final int MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY = 2;
}
