// Where the core's log messages go when the app has given them nowhere else to go.

#include "CMHKVCrypto.h"

#include <stdio.h>

#ifdef __ANDROID__
#  include <android/log.h>
#endif

void mhkv_log_write(int32_t level, const char *function, const char *message) {
#ifdef __ANDROID__
  // An app's standard error goes nowhere on Android.
  int priority = level >= 3 ? ANDROID_LOG_ERROR : level == 2 ? ANDROID_LOG_WARN : ANDROID_LOG_INFO;
  __android_log_print(priority, "MHKV", "<%s> %s", function, message);
#else
  const char *name = level >= 3 ? "error" : level == 2 ? "warning" : "info";
  fprintf(stderr, "[MHKV] <%s> %s: %s\n", function, name, message);
#endif
}
