package io.github.mhayes853.mhkv.jni;

@FunctionalInterface
public interface LogCallback {
  void onMessage(int level, byte[] text, byte[] file, byte[] function, int line);
}
