// What the static library needs on Linux that Kotlin/Native does not link: its toolchain has an older
// glibc and libstdc++ than the ones the Swift runtime was built against.
//
// All of it is weak, so that a program that links the real ones uses those.
//
// Build this as C11. In C23, glibc's headers turn `strtol` into `__isoc23_strtol`, which would then
// call itself.

#include <stdarg.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>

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
