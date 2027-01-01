package io.github.mhayes853.mhkv.java.gson;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import io.github.mhayes853.mhkv.java.Converter;

/** JSON strings encoded with the application's Gson instance. */
public final class GsonConverter {
  private GsonConverter() {}

  public static <T> Converter<T> of(Gson gson, Class<T> type) {
    return of(gson, TypeToken.get(type));
  }

  public static <T> Converter<T> of(Gson gson, TypeToken<T> type) {
    return Converter.STRING.map(json -> gson.fromJson(json, type),
      value -> gson.toJson(value, type.getType()));
  }
}
