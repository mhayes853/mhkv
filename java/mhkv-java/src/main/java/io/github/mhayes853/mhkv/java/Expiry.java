package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

import java.time.Duration;
import java.time.Instant;

/** Deadlines use the device clock. The store rounds durations up to whole seconds. */
public final class Expiry {
  public static final Expiry DEFAULT = new Expiry(MHKV_EXPIRY_DEFAULT);
  public static final Expiry NEVER = new Expiry(LIB.mhkv_expiry_never());

  final long bits;

  private Expiry(long bits) { this.bits = bits; }

  public static Expiry after(Duration duration) {
    return new Expiry(LIB.mhkv_expiry_after(seconds(duration)));
  }

  public static Expiry at(Instant deadline) {
    return new Expiry(LIB.mhkv_expiry_at(deadline.getEpochSecond() + deadline.getNano() / 1e9));
  }
}
