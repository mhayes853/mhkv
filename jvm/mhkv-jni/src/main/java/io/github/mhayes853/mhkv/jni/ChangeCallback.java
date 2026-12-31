package io.github.mhayes853.mhkv.jni;

@FunctionalInterface
public interface ChangeCallback {
  // The batch address expires on return. The packed keys are a copy.
  void onChange(long batch, int kind, int wholeStoreReason, boolean isExternal, byte[] keys);
}
