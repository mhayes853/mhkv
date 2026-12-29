package io.github.mhayes853.mhkv.jni;

/** {@code mhkv_log_callback}. The strings are UTF-8, without a terminator. It must not throw. */
@FunctionalInterface
public interface LogCallback {
  void onMessage(int level, byte[] text, byte[] file, byte[] function, int line);
}
