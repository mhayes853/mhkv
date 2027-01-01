package io.github.mhayes853.mhkv.java;

/** An unsuccessful store operation, including its original native status code. */
public final class MMKVException extends RuntimeException {
  private static final long serialVersionUID = 1L;
  private final int code;

  MMKVException(int code) {
    super(Native.LIB.mhkv_status_message(code));
    this.code = code;
  }

  public int code() { return code; }
  public Status status() { return Status.of(code); }

  static void check(int code) {
    if (code != Status.OK.code()) throw new MMKVException(code);
  }
}
