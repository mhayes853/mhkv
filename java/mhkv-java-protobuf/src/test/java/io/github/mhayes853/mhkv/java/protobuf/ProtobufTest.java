package io.github.mhayes853.mhkv.java.protobuf;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import com.google.protobuf.InvalidProtocolBufferException;
import com.google.protobuf.StringValue;
import io.github.mhayes853.mhkv.java.*;

class ProtobufTest {
  @Test void binaryMessages() {
    try (var store = MMKVStore.openTemporary()) {
      var key = Key.of("message", ProtobufConverter.of(StringValue.parser()));
      var message = StringValue.of("Sam");
      assertTrue(store.set(key, message));
      assertArrayEquals(message.toByteArray(), store.getBytes("message").orElseThrow());
      assertEquals(message, store.get(key).orElseThrow());
      store.set("message", new byte[] {-1});
      assertInstanceOf(InvalidProtocolBufferException.class,
        assertThrows(ConversionException.class, () -> store.get(key)).getCause());
    }
  }
}
