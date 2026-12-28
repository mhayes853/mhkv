// Enough of <sys/sysctl.h> to compile `crc32.c` for Apple's platforms without their SDKs.
#pragma once
#include <stddef.h>
int sysctlbyname(const char *, void *, size_t *, void *, size_t);
