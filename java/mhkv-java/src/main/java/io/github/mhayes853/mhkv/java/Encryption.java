package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

import java.nio.charset.StandardCharsets;

/** Key material is copied. The store validates key lengths when opening or rekeying. */
public final class Encryption {
  public static final Encryption NONE = new Encryption(MHKV_ENCRYPTION_NONE, new byte[0]);

  final int cipher;
  private final byte[] key;

  private Encryption(int cipher, byte[] key) {
    this.cipher = cipher;
    this.key = key.clone();
  }

  byte[] key() { return key.clone(); }

  public static Encryption aes128(byte[] key) { return new Encryption(MHKV_ENCRYPTION_AES128, key); }
  public static Encryption aes256(byte[] key) { return new Encryption(MHKV_ENCRYPTION_AES256, key); }
  public static Encryption aes128(String key) { return aes128(key.getBytes(StandardCharsets.UTF_8)); }
  public static Encryption aes256(String key) { return aes256(key.getBytes(StandardCharsets.UTF_8)); }
}
