package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

import java.time.Duration;
import java.util.Objects;
import java.util.function.LongConsumer;

/** How a multi-process store learns of changes while listeners are attached. */
public final class ExternalChanges {
  public static final ExternalChanges DEFAULT = system(MHKV_EXTERNAL_CHANGES_DEFAULT);
  public static final ExternalChanges MANUAL = system(LIB.mhkv_external_changes_manual());
  public static final ExternalChanges NOTIFICATIONS_ONLY =
    system(LIB.mhkv_external_changes_notifications_only());

  /** Null when the operating system carries the notifications. */
  final ChangeTransport transport;
  private final LongConsumer option;

  private ExternalChanges(ChangeTransport transport, LongConsumer option) {
    this.transport = transport;
    this.option = option;
  }

  void applyTo(long configuration) { option.accept(configuration); }

  public static ExternalChanges polling(Duration interval, boolean notifications) {
    return system(LIB.mhkv_external_changes_polling(seconds(interval), notifications));
  }

  /** Uses a transport instead of notifications. Every process sharing the store needs one. */
  public static ExternalChanges transport(ChangeTransport transport) {
    // Zero disables polling.
    return transport(transport, 0);
  }

  /** Also polls, to notice writers that have no transport. */
  public static ExternalChanges transport(ChangeTransport transport, Duration pollingInterval) {
    // An explicit zero is invalid, as it is for polling alone, and fails at open.
    return transport(transport, pollingInterval.isZero() ? Double.NaN : seconds(pollingInterval));
  }

  private static ExternalChanges system(long bits) {
    return new ExternalChanges(
      null, config -> LIB.mhkv_configuration_set_external_changes(config, bits));
  }

  private static ExternalChanges transport(ChangeTransport transport, double pollingSeconds) {
    Objects.requireNonNull(transport);
    return new ExternalChanges(transport, config ->
      LIB.mhkv_configuration_set_change_transport(
        config, pollingSeconds, message -> callback(() -> transport.send(message))));
  }
}
