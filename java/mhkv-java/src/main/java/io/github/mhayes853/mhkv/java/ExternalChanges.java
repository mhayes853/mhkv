package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

import java.time.Duration;

/** How a multi-process store learns of changes while listeners are attached. */
public final class ExternalChanges {
  public static final ExternalChanges DEFAULT = new ExternalChanges(MHKV_EXTERNAL_CHANGES_DEFAULT);
  public static final ExternalChanges MANUAL = new ExternalChanges(LIB.mhkv_external_changes_manual());
  public static final ExternalChanges NOTIFICATIONS_ONLY =
    new ExternalChanges(LIB.mhkv_external_changes_notifications_only());

  final long bits;

  private ExternalChanges(long bits) { this.bits = bits; }

  public static ExternalChanges polling(Duration interval, boolean notifications) {
    return new ExternalChanges(LIB.mhkv_external_changes_polling(seconds(interval), notifications));
  }
}
