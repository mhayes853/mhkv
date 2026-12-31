package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

import java.util.function.Consumer;

/** Process-wide logging shared by all JVM bindings. Handlers must never access a store. */
public final class MMKVLog {
  private MMKVLog() {}

  public enum Level {
    INFO(MHKV_LOG_INFO), WARNING(MHKV_LOG_WARNING), ERROR(MHKV_LOG_ERROR), NONE(MHKV_LOG_NONE);

    final int code;
    Level(int code) { this.code = code; }

    static Level of(int code) {
      for (var level : values()) if (code == level.code) return level;
      return ERROR;
    }
  }

  public record Message(Level level, String text, String file, String function, int line) {}

  public static Level minimumLevel() { return Level.of(LIB.mhkv_log_minimum_level()); }
  public static void setMinimumLevel(Level level) { LIB.mhkv_log_set_minimum_level(level.code); }

  /** Pass null to restore the native log destination. */
  public static void setHandler(Consumer<Message> handler) {
    LIB.mhkv_log_set_handler(handler == null ? null : (level, text, file, function, line) ->
      callback(() -> handler.accept(new Message(
        Level.of(level), utf8(text), utf8(file), utf8(function), line))));
  }

  public static void useLogger(System.Logger logger) {
    setHandler(message -> logger.log(switch (message.level()) {
      case INFO -> System.Logger.Level.INFO;
      case WARNING -> System.Logger.Level.WARNING;
      case ERROR -> System.Logger.Level.ERROR;
      case NONE -> System.Logger.Level.OFF;
    }, message.text()));
  }
}
