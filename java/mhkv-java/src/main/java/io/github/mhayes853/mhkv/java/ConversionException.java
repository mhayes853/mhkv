package io.github.mhayes853.mhkv.java;

/** Wraps a checked serialization error without losing its cause. */
public final class ConversionException extends RuntimeException {
  private static final long serialVersionUID = 1L;

  public ConversionException(Throwable cause) { super(cause); }
}
