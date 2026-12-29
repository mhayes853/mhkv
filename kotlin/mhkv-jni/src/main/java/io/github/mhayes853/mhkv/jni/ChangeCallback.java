package io.github.mhayes853.mhkv.jni;

/** {@code mhkv_change_callback}. It must not throw. */
@FunctionalInterface
public interface ChangeCallback {
  /**
   * The parameters are a {@code mhkv_change_batch} and its fields.
   *
   * @param batch The address of the batch, which is only valid until this returns.
   * @param keys A packed list of the batch's keys, copied out of it.
   */
  void onChange(long batch, int kind, int wholeStoreReason, boolean isExternal, byte[] keys);
}
