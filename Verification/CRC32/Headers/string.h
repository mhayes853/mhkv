// Enough of <string.h> to compile `crc32.c` for any target without its C library.
#pragma once
#include <stddef.h>
#define memcpy __builtin_memcpy
