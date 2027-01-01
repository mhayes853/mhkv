package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

/** A failure reported while a store is being loaded. */
public record IntegrityFailure(String storeId, Kind kind) {
  public enum Kind { CHECKSUM, FILE_LENGTH, WRONG_ENCRYPTION_KEY }

  static IntegrityFailure of(byte[] id, int kind) {
    return new IntegrityFailure(utf8(id), switch (kind) {
      case MHKV_INTEGRITY_FAILURE_FILE_LENGTH -> Kind.FILE_LENGTH;
      case MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY -> Kind.WRONG_ENCRYPTION_KEY;
      default -> Kind.CHECKSUM;
    });
  }
}
