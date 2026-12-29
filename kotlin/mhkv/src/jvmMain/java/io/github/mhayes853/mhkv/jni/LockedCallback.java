package io.github.mhayes853.mhkv.jni;

/** {@code mhkv_locked_callback}. It must not throw. */
@FunctionalInterface
public interface LockedCallback {
  void run();
}
