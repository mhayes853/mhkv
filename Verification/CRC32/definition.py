"""What the code is proved to compute: the CRC-32 of zlib, one bit at a time."""

POLYNOMIAL = 0xEDB88320
TERMS = [i for i in range(32) if POLYNOMIAL >> i & 1]


def remainder(crc, data):
    """Continues the remainder `crc` over the bits `data`, without the inversions around it."""
    crc = list(crc)
    for start in range(0, len(data), 8):
        for i, bit in enumerate(data[start : start + 8]):
            crc[i] ^= bit
        for _ in range(8):
            lowest = crc.pop(0)
            crc.append(0)
            for i in TERMS:
                crc[i] ^= lowest
    return tuple(crc)
