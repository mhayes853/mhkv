package io.github.mhayes853.mhkv.java.protobuf;

import com.google.protobuf.InvalidProtocolBufferException;
import com.google.protobuf.MessageLite;
import com.google.protobuf.Parser;
import io.github.mhayes853.mhkv.java.ConversionException;
import io.github.mhayes853.mhkv.java.Converter;

/** Stores the binary wire format produced by a generated message. */
public final class ProtobufConverter {
  private ProtobufConverter() {}

  public static <T extends MessageLite> Converter<T> of(Parser<T> parser) {
    return Converter.BYTES.map(bytes -> {
      try {
        return parser.parseFrom(bytes);
      } catch (InvalidProtocolBufferException error) {
        throw new ConversionException(error);
      }
    }, MessageLite::toByteArray);
  }
}
