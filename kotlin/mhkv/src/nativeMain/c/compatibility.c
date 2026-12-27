// What the static library needs on Linux that Kotlin/Native does not link: its toolchain has no
// zlib, and its glibc and libstdc++ are older than the ones the Swift runtime was built against.
//
// All of it is weak, so that a program that links the real ones uses those.
//
// Build this as C11. In C23, glibc's headers turn `strtol` into `__isoc23_strtol`, which would then
// call itself.

#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#define POLYNOMIAL 0xEDB88320u

static uint32_t tables[8][256];

__attribute__((constructor)) static void make_tables(void) {
  for (uint32_t byte = 0; byte < 256; byte++) {
    uint32_t value = byte;
    for (int bit = 0; bit < 8; bit++) value = (value >> 1) ^ (POLYNOMIAL & -(value & 1));
    tables[0][byte] = value;
  }
  for (int table = 1; table < 8; table++) {
    for (int byte = 0; byte < 256; byte++) {
      uint32_t value = tables[table - 1][byte];
      tables[table][byte] = (value >> 8) ^ tables[0][value & 0xFF];
    }
  }
}

// zlib's `crc32`, eight bytes at a time.
__attribute__((weak)) unsigned long crc32(
  unsigned long crc, const unsigned char *bytes, unsigned int count) {
  if (bytes == NULL) return 0;
  uint32_t value = ~(uint32_t)crc;
  for (; count >= 8; bytes += 8, count -= 8) {
    value ^= (uint32_t)bytes[0] | (uint32_t)bytes[1] << 8 | (uint32_t)bytes[2] << 16
      | (uint32_t)bytes[3] << 24;
    value = tables[7][value & 0xFF] ^ tables[6][(value >> 8) & 0xFF]
      ^ tables[5][(value >> 16) & 0xFF] ^ tables[4][value >> 24] ^ tables[3][bytes[4]]
      ^ tables[2][bytes[5]] ^ tables[1][bytes[6]] ^ tables[0][bytes[7]];
  }
  while (count-- > 0) value = (value >> 8) ^ tables[0][(value ^ *bytes++) & 0xFF];
  return (uint32_t)~value;
}

// `std::__throw_bad_array_new_length()`, which GCC 11 added. It never returns.
__attribute__((weak, noreturn)) void _ZSt28__throw_bad_array_new_lengthv(void) { abort(); }

// What glibc 2.38 added. The Swift toolchains for distributions that have it use these.

// The `__isoc23_` functions also read binary numbers such as "0b1", which these do not. The Swift
// runtime reads its environment variables and files of `/proc` with them.
__attribute__((weak)) long __isoc23_strtol(const char *string, char **end, int base) {
  return strtol(string, end, base);
}

__attribute__((weak)) long long __isoc23_strtoll(const char *string, char **end, int base) {
  return strtoll(string, end, base);
}

__attribute__((weak)) int __isoc23_sscanf(const char *string, const char *format, ...) {
  va_list arguments;
  va_start(arguments, format);
  int count = vsscanf(string, format, arguments);
  va_end(arguments);
  return count;
}

__attribute__((weak)) size_t strlcpy(char *destination, const char *source, size_t capacity) {
  size_t length = 0;
  for (; source[length] != '\0'; length++) {
    if (length + 1 < capacity) destination[length] = source[length];
  }
  if (capacity > 0) destination[length < capacity ? length : capacity - 1] = '\0';
  return length;
}
