package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

/** All openers of the same files must agree on their access mode. */
public enum Mode {
  SINGLE_PROCESS(MHKV_MODE_SINGLE_PROCESS),
  MULTI_PROCESS(MHKV_MODE_MULTI_PROCESS);

  final int code;

  Mode(int code) { this.code = code; }
}
