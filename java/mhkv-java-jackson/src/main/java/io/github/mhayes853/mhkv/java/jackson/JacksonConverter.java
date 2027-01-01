package io.github.mhayes853.mhkv.java.jackson;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JavaType;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.mhayes853.mhkv.java.ConversionException;
import io.github.mhayes853.mhkv.java.Converter;
import java.io.IOException;

/** JSON strings encoded with the application's Jackson 2 mapper. */
public final class JacksonConverter {
  private JacksonConverter() {}

  public static <T> Converter<T> of(ObjectMapper mapper, Class<T> type) {
    return create(mapper, mapper.constructType(type));
  }

  public static <T> Converter<T> of(ObjectMapper mapper, TypeReference<T> type) {
    return create(mapper, mapper.constructType(type));
  }

  private static <T> Converter<T> create(ObjectMapper mapper, JavaType type) {
    var reader = mapper.readerFor(type);
    var writer = mapper.writerFor(type);
    return Converter.STRING.map(json -> {
      try {
        return reader.readValue(json);
      } catch (IOException failure) {
        throw new ConversionException(failure);
      }
    }, value -> {
      try {
        return writer.writeValueAsString(value);
      } catch (IOException failure) {
        throw new ConversionException(failure);
      }
    });
  }
}
