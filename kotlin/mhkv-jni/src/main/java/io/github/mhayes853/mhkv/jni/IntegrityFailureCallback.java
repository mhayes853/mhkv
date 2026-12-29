package io.github.mhayes853.mhkv.jni;

/**
 * {@code mhkv_integrity_failure_callback}. The identifier is UTF-8, without a terminator. It must
 * not throw.
 */
@FunctionalInterface
public interface IntegrityFailureCallback {
  void onFailure(byte[] id, int kind);
}
