// Enough of <sys/auxv.h> to compile `crc32.c` for any target without its C library.
#pragma once
#define AT_HWCAP 16
unsigned long getauxval(unsigned long type);
