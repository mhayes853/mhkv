// The CRC-32 MMKV checksums its data with, which is that of zlib's `crc32`. MMKV v2.4.3 computes it
// (`crc32/Checksum.h` and `crc32_armv8.cpp`) with the ARMv8 CRC32 instructions on 64-bit ARM Linux
// and Android when the CPU has them, and with zlib otherwise.
//
// This does not use zlib, which not every platform has. It uses the first of these the CPU can run:
//
// - The ARMv8 CRC32 instructions, on Apple platforms too.
// - Carry-less multiplication, on 64-bit x86 and on 64-bit ARM. Apple's A8 and A9, the oldest CPUs
//   that iOS 16 and tvOS 16 run on, have it but not the CRC32 instructions.
// - Tables. They also do the short records, which end before a multiplication pays off.
//
// `Verification/CRC32` proves that each of them computes the same checksum as zlib.

#include "CMHKVCrypto.h"

#include <string.h>

// Slice-by-8 tables for the CRC-32: `sliceTables[n][i]` is the remainder of the byte `i` followed by
// `n` zero bytes. A byte's remainder is the XOR of those of its bits, so the eight for its bits,
// lowest first, are enough for the compiler to work out the other 248.
#define ENTRY(i, b0, b1, b2, b3, b4, b5, b6, b7) \
  (((i) & 0x01 ? b0 : 0) ^ ((i) & 0x02 ? b1 : 0) ^ ((i) & 0x04 ? b2 : 0) ^ ((i) & 0x08 ? b3 : 0) \
    ^ ((i) & 0x10 ? b4 : 0) ^ ((i) & 0x20 ? b5 : 0) ^ ((i) & 0x40 ? b6 : 0) ^ ((i) & 0x80 ? b7 : 0))
#define ENTRIES_4(i, ...) \
  ENTRY((i), __VA_ARGS__), ENTRY((i) + 1, __VA_ARGS__), \
  ENTRY((i) + 2, __VA_ARGS__), ENTRY((i) + 3, __VA_ARGS__)
#define ENTRIES_16(i, ...) \
  ENTRIES_4((i), __VA_ARGS__), ENTRIES_4((i) + 4, __VA_ARGS__), \
  ENTRIES_4((i) + 8, __VA_ARGS__), ENTRIES_4((i) + 12, __VA_ARGS__)
#define ENTRIES_64(i, ...) \
  ENTRIES_16((i), __VA_ARGS__), ENTRIES_16((i) + 16, __VA_ARGS__), \
  ENTRIES_16((i) + 32, __VA_ARGS__), ENTRIES_16((i) + 48, __VA_ARGS__)
#define TABLE(...) \
  { ENTRIES_64(0, __VA_ARGS__), ENTRIES_64(64, __VA_ARGS__), \
    ENTRIES_64(128, __VA_ARGS__), ENTRIES_64(192, __VA_ARGS__) }

static const uint32_t sliceTables[8][256] = {
  TABLE(0x77073096, 0xee0e612c, 0x076dc419, 0x0edb8832, 0x1db71064, 0x3b6e20c8, 0x76dc4190, 0xedb88320),
  TABLE(0x191b3141, 0x32366282, 0x646cc504, 0xc8d98a08, 0x4ac21251, 0x958424a2, 0xf0794f05, 0x3b83984b),
  TABLE(0x01c26a37, 0x0384d46e, 0x0709a8dc, 0x0e1351b8, 0x1c26a370, 0x384d46e0, 0x709a8dc0, 0xe1351b80),
  TABLE(0xb8bc6765, 0xaa09c88b, 0x8f629757, 0xc5b428ef, 0x5019579f, 0xa032af3e, 0x9b14583d, 0xed59b63b),
  TABLE(0x3d6029b0, 0x7ac05360, 0xf580a6c0, 0x30704bc1, 0x60e09782, 0xc1c12f04, 0x58f35849, 0xb1e6b092),
  TABLE(0xcb5cd3a5, 0x4dc8a10b, 0x9b914216, 0xec53826d, 0x03d6029b, 0x07ac0536, 0x0f580a6c, 0x1eb014d8),
  TABLE(0xa6770bb4, 0x979f1129, 0xf44f2413, 0x33ef4e67, 0x67de9cce, 0xcfbd399c, 0x440b7579, 0x8816eaf2),
  TABLE(0xccaa009e, 0x4225077d, 0x844a0efa, 0xd3e51bb5, 0x7cbb312b, 0xf9766256, 0x299dc2ed, 0x533b85da),
};

#undef ENTRY
#undef ENTRIES_4
#undef ENTRIES_16
#undef ENTRIES_64
#undef TABLE

// The checksum without the inversions at its start and end, so that it can continue one that a
// multiplication began.
static inline uint32_t sliceRemainder(uint32_t crc, const uint8_t *buf, size_t length) {
  for (; length >= 8; length -= 8, buf += 8) {
    uint32_t low, high;
    memcpy(&low, buf, 4);
    memcpy(&high, buf + 4, 4);
    low ^= crc;
    crc = sliceTables[7][low & 0xff] ^ sliceTables[6][(low >> 8) & 0xff]
        ^ sliceTables[5][(low >> 16) & 0xff] ^ sliceTables[4][low >> 24]
        ^ sliceTables[3][high & 0xff] ^ sliceTables[2][(high >> 8) & 0xff]
        ^ sliceTables[1][(high >> 16) & 0xff] ^ sliceTables[0][high >> 24];
  }
  if (length >= 4) {
    uint32_t word;
    memcpy(&word, buf, 4);
    crc ^= word;
    crc = sliceTables[3][crc & 0xff] ^ sliceTables[2][(crc >> 8) & 0xff]
        ^ sliceTables[1][(crc >> 16) & 0xff] ^ sliceTables[0][crc >> 24];
    buf += 4;
    length -= 4;
  }
  while (length--) {
    crc = sliceTables[0][(crc ^ *buf++) & 0xff] ^ (crc >> 8);
  }
  return crc;
}

uint32_t mhkv_crc32_portable(uint32_t crc, const uint8_t *buf, size_t length) {
  return ~sliceRemainder(~crc, buf, length);
}

#if defined(__aarch64__) && (defined(__linux__) || defined(__APPLE__))
#  include <arm_neon.h>
#  include <stdatomic.h>
#  if defined(__linux__)
#    include <sys/auxv.h>
#    ifndef HWCAP_CRC32
#      define HWCAP_CRC32 (1 << 7)
#    endif
#    ifndef HWCAP_PMULL
#      define HWCAP_PMULL (1 << 4)
#    endif
#  else
#    include <sys/sysctl.h>
#  endif

#  define TARGET_CRC __attribute__((target("crc")))
#  define TARGET_PMULL __attribute__((target("aes")))

TARGET_CRC static inline uint32_t armv8Small(uint32_t crc, const uint8_t *buf, size_t length) {
  if (length >= 4) {
    uint32_t word;
    memcpy(&word, buf, 4);
    crc = __builtin_arm_crc32w(crc, word);
    buf += 4;
    length -= 4;
  }
  if (length >= 2) {
    uint16_t half;
    memcpy(&half, buf, 2);
    crc = __builtin_arm_crc32h(crc, half);
    buf += 2;
    length -= 2;
  }
  if (length >= 1) {
    crc = __builtin_arm_crc32b(crc, *buf);
  }
  return crc;
}

TARGET_CRC static uint32_t armv8Checksum(uint32_t crc, const uint8_t *buf, size_t length) {
  crc = ~crc;
  // Up to an 8-byte boundary, then eight bytes at a time.
  size_t misalignment = (size_t)(-(uintptr_t)buf) & 7;
  size_t head = length < misalignment ? length : misalignment;
  crc = armv8Small(crc, buf, head);
  buf += head;
  length -= head;
  for (; length >= 64; length -= 64, buf += 64) {
    uint64_t words[8];
    memcpy(words, buf, 64);
    crc = __builtin_arm_crc32d(crc, words[0]);
    crc = __builtin_arm_crc32d(crc, words[1]);
    crc = __builtin_arm_crc32d(crc, words[2]);
    crc = __builtin_arm_crc32d(crc, words[3]);
    crc = __builtin_arm_crc32d(crc, words[4]);
    crc = __builtin_arm_crc32d(crc, words[5]);
    crc = __builtin_arm_crc32d(crc, words[6]);
    crc = __builtin_arm_crc32d(crc, words[7]);
  }
  for (; length >= 8; length -= 8, buf += 8) {
    uint64_t word;
    memcpy(&word, buf, 8);
    crc = __builtin_arm_crc32d(crc, word);
  }
  crc = armv8Small(crc, buf, length);
  return ~crc;
}

TARGET_PMULL static inline uint64x2_t fold128(uint64x2_t x, uint64x2_t k) {
  poly128_t low = vmull_p64((poly64_t)vgetq_lane_u64(x, 0), (poly64_t)vgetq_lane_u64(k, 0));
  poly128_t high = vmull_high_p64(vreinterpretq_p64_u64(x), vreinterpretq_p64_u64(k));
  return veorq_u64(vreinterpretq_u64_p128(low), vreinterpretq_u64_p128(high));
}

TARGET_PMULL static inline uint64x2_t load128(const uint8_t *buf) {
  return vreinterpretq_u64_u8(vld1q_u8(buf));
}

// Folds the data to 16 bytes with the same remainder, and leaves those and what follows them to the
// tables. It goes through 128 bytes at a time, twice what `pclmulChecksum` does on x86, which Apple's
// CPUs need to be kept busy.
TARGET_PMULL static uint32_t pmullChecksum(uint32_t crc, const uint8_t *buf, size_t length) {
  if (length < 64) {
    return mhkv_crc32_portable(crc, buf, length);
  }
  const uint64x2_t by128Bytes = {0x1e88ef372ULL, 0x14a7fe880ULL};
  const uint64x2_t by16Bytes = {0x1751997d0ULL, 0x0ccaa009eULL};
  const uint64x2_t initial = {(uint32_t)~crc, 0};

  uint64x2_t x = veorq_u64(load128(buf), initial);
  if (length >= 128) {
    uint64x2_t lanes[8] = {x};
    for (int i = 1; i < 8; ++i) lanes[i] = load128(buf + 16 * i);
    buf += 128;
    length -= 128;
    for (; length >= 128; length -= 128, buf += 128) {
      for (int i = 0; i < 8; ++i) {
        lanes[i] = veorq_u64(fold128(lanes[i], by128Bytes), load128(buf + 16 * i));
      }
    }
    x = lanes[0];
    for (int i = 1; i < 8; ++i) x = veorq_u64(fold128(x, by16Bytes), lanes[i]);
  } else {
    buf += 16;
    length -= 16;
  }
  for (; length >= 16; length -= 16, buf += 16) {
    x = veorq_u64(fold128(x, by16Bytes), load128(buf));
  }

  uint8_t folded[16];
  vst1q_u8(folded, vreinterpretq_u8_u64(x));
  return ~sliceRemainder(sliceRemainder(0, folded, sizeof(folded)), buf, length);
}

enum { UNCHECKED, CRC32_INSTRUCTIONS, CARRYLESS_MULTIPLICATION, TABLES };

// Checking twice is harmless, so the race to store the result is too.
static _Atomic int hardwareState = UNCHECKED;

#  if defined(__linux__)
static int checkHardware(void) {
  unsigned long capabilities = getauxval(AT_HWCAP);
  if (capabilities & HWCAP_CRC32) return CRC32_INSTRUCTIONS;
  return (capabilities & HWCAP_PMULL) ? CARRYLESS_MULTIPLICATION : TABLES;
}
#  elif defined(__ARM_FEATURE_CRC32)
// The target's baseline CPU has them, as every Apple silicon Mac does.
static int checkHardware(void) { return CRC32_INSTRUCTIONS; }
#  else
static int checkHardware(void) {
  int value = 0;
  size_t size = sizeof(value);
  bool hasCRC32 = sysctlbyname("hw.optional.armv8_crc32", &value, &size, NULL, 0) == 0 && value != 0;
  // Every 64-bit ARM CPU of Apple's can multiply.
  return hasCRC32 ? CRC32_INSTRUCTIONS : CARRYLESS_MULTIPLICATION;
}
#  endif

static int hardware(void) {
  int state = atomic_load_explicit(&hardwareState, memory_order_relaxed);
  if (state == UNCHECKED) {
    state = checkHardware();
    atomic_store_explicit(&hardwareState, state, memory_order_relaxed);
  }
  return state;
}

uint32_t mhkv_crc32(uint32_t crc, const uint8_t *buf, size_t length) {
  if (length == 0) {
    return crc;
  }
  switch (hardware()) {
    case CRC32_INSTRUCTIONS: return armv8Checksum(crc, buf, length);
    case CARRYLESS_MULTIPLICATION: return pmullChecksum(crc, buf, length);
    default: return mhkv_crc32_portable(crc, buf, length);
  }
}

bool mhkv_crc32_uses_hardware(void) { return hardware() != TABLES; }

uint32_t mhkv_crc32_pmull(uint32_t crc, const uint8_t *buf, size_t length) {
#  if defined(__linux__)
  if (!(getauxval(AT_HWCAP) & HWCAP_PMULL)) return mhkv_crc32_portable(crc, buf, length);
#  endif
  return pmullChecksum(crc, buf, length);
}

#elif defined(__x86_64__)
#  include <cpuid.h>
#  include <smmintrin.h>
#  include <stdatomic.h>
#  include <wmmintrin.h>

#  define TARGET_PCLMUL __attribute__((target("pclmul,sse4.1")))

TARGET_PCLMUL static inline __m128i fold128(__m128i x, __m128i k) {
  __m128i lo = _mm_clmulepi64_si128(x, k, 0x00);
  __m128i hi = _mm_clmulepi64_si128(x, k, 0x11);
  return _mm_xor_si128(lo, hi);
}

TARGET_PCLMUL static uint32_t pclmulChecksum(uint32_t crc, const uint8_t *buf, size_t length) {
  if (length < 16) {
    return mhkv_crc32_portable(crc, buf, length);
  }
  const __m128i k1k2 = _mm_set_epi64x(0x1c6e41596LL, 0x154442bd4LL);
  const __m128i k3k4 = _mm_set_epi64x(0x0ccaa009eLL, 0x1751997d0LL);
  const __m128i k5k6 = _mm_set_epi64x(0x163cd6124LL, 0x0ccaa009eLL);
  const __m128i muPoly = _mm_set_epi64x(0x1db710641LL, 0x1f7011641LL);
  const __m128i mask32 = _mm_set_epi32(0, 0, 0, -1);

  __m128i x3;
  __m128i init = _mm_cvtsi32_si128((int)(~crc));
  if (length >= 64) {
    __m128i x0 = _mm_xor_si128(_mm_loadu_si128((const __m128i *)(buf + 0)), init);
    __m128i x1 = _mm_loadu_si128((const __m128i *)(buf + 16));
    __m128i x2 = _mm_loadu_si128((const __m128i *)(buf + 32));
    x3 = _mm_loadu_si128((const __m128i *)(buf + 48));
    buf += 64;
    length -= 64;

    while (length >= 64) {
      x0 = _mm_xor_si128(fold128(x0, k1k2), _mm_loadu_si128((const __m128i *)(buf + 0)));
      x1 = _mm_xor_si128(fold128(x1, k1k2), _mm_loadu_si128((const __m128i *)(buf + 16)));
      x2 = _mm_xor_si128(fold128(x2, k1k2), _mm_loadu_si128((const __m128i *)(buf + 32)));
      x3 = _mm_xor_si128(fold128(x3, k1k2), _mm_loadu_si128((const __m128i *)(buf + 48)));
      buf += 64;
      length -= 64;
    }
    x1 = _mm_xor_si128(fold128(x0, k3k4), x1);
    x2 = _mm_xor_si128(fold128(x1, k3k4), x2);
    x3 = _mm_xor_si128(fold128(x2, k3k4), x3);
  } else {
    x3 = _mm_xor_si128(_mm_loadu_si128((const __m128i *)buf), init);
    buf += 16;
    length -= 16;
  }

  while (length >= 16) {
    x3 = _mm_xor_si128(fold128(x3, k3k4), _mm_loadu_si128((const __m128i *)buf));
    buf += 16;
    length -= 16;
  }

  // Fold 128 bits -> 64 bits, then Barrett-reduce to 32 bits.
  __m128i t = _mm_xor_si128(_mm_clmulepi64_si128(x3, k5k6, 0x00), _mm_srli_si128(x3, 8));
  t = _mm_xor_si128(_mm_clmulepi64_si128(_mm_and_si128(t, mask32), k5k6, 0x10), _mm_srli_si128(t, 4));
  __m128i q = _mm_and_si128(_mm_clmulepi64_si128(_mm_and_si128(t, mask32), muPoly, 0x00), mask32);
  __m128i r = _mm_xor_si128(_mm_clmulepi64_si128(q, muPoly, 0x10), t);
  uint32_t result = ~(uint32_t)_mm_extract_epi32(r, 1);

  if (length > 0) {
    result = mhkv_crc32_portable(result, buf, length);
  }
  return result;
}

static _Atomic int hardwareState = 0;

static bool hasHardware(void) {
  int state = atomic_load_explicit(&hardwareState, memory_order_relaxed);
  if (state == 0) {
    unsigned int eax = 0, ebx = 0, ecx = 0, edx = 0;
    const unsigned int needed = (1u << 1) | (1u << 19);  // PCLMULQDQ | SSE4.1
    bool supported = __get_cpuid(1, &eax, &ebx, &ecx, &edx) && ((ecx & needed) == needed);
    state = supported ? 1 : 2;
    atomic_store_explicit(&hardwareState, state, memory_order_relaxed);
  }
  return state == 1;
}

uint32_t mhkv_crc32(uint32_t crc, const uint8_t *buf, size_t length) {
  if (length == 0) {
    return crc;
  }
  return hasHardware() ? pclmulChecksum(crc, buf, length) : mhkv_crc32_portable(crc, buf, length);
}

bool mhkv_crc32_uses_hardware(void) { return hasHardware(); }

#else

uint32_t mhkv_crc32(uint32_t crc, const uint8_t *buf, size_t length) {
  return mhkv_crc32_portable(crc, buf, length);
}

bool mhkv_crc32_uses_hardware(void) { return false; }

#endif
