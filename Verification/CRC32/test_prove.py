"""Checks the proof itself: that it fails for code that is wrong, whatever is wrong with it.

A proof that never fails says nothing, so this breaks `crc32.c` in one place at a time.
"""

import re
import unittest
import zlib
from concurrent.futures import ProcessPoolExecutor
from random import Random

import affine
from affine import ProofError
from definition import remainder
from prove import LIBRARY, TARGETS, prove_target

SOURCE = (LIBRARY / "crc32.c").read_text()
X86, ARM = TARGETS[:2]

# What to replace, with what, and a target that has the code.
MISTAKES = [
    # The tables
    ("low ^= crc;", "high ^= crc;", X86),
    ("sliceTables[6][(low >> 8)", "sliceTables[5][(low >> 8)", X86),
    ("^ (crc >> 8);", "^ (crc >> 7);", X86),
    ("    buf += 4;\n    length -= 4;\n  }\n  while", "    buf += 4;\n    length -= 3;\n  }\n  while", X86),
    ("while (length--)", "while (--length)", X86),
    ("~sliceRemainder(~crc, buf, length)", "~sliceRemainder(crc, buf, length)", X86),
    # x86
    ("fold128(x1, k3k4), x2)", "fold128(x0, k3k4), x2)", X86),
    ("_mm_clmulepi64_si128(x, k, 0x11)", "_mm_clmulepi64_si128(x, k, 0x10)", X86),
    ("_mm_extract_epi32(r, 1)", "_mm_extract_epi32(r, 0)", X86),
    ("_mm_srli_si128(t, 4)", "_mm_srli_si128(t, 3)", X86),
    ("(buf + 48)));\n      buf += 64;", "(buf + 32)));\n      buf += 64;", X86),
    ("  if (length > 0) {\n    result", "  if (length > 1) {\n    result", X86),
    ("(const __m128i *)buf), init);", "(const __m128i *)buf), mask32);", X86),
    # ARM
    ("size_t head = length < misalignment ? length : misalignment;", "size_t head = misalignment;", ARM),
    ("__builtin_arm_crc32d(crc, words[5])", "__builtin_arm_crc32d(crc, words[4])", ARM),
    ("__builtin_arm_crc32h(crc, half);\n    buf += 2;", "__builtin_arm_crc32h(crc, half);\n    buf += 1;", ARM),
    ("fold128(x, by16Bytes), lanes[i]", "fold128(x, by128Bytes), lanes[i]", ARM),
    ("{(uint32_t)~crc, 0}", "{(uint32_t)crc, 0}", ARM),
    ("lanes[i] = load128(buf + 16 * i);", "lanes[i] = load128(buf + 15 * i);", ARM),
    ("sliceRemainder(0, folded, sizeof(folded))", "sliceRemainder(0, folded, 15)", ARM),
    # Past the end of the data, or of the tables
    ("memcpy(&high, buf + 4, 4)", "memcpy(&high, buf + 5, 4)", X86),
    ("sliceTables[0][(crc ^ *buf++) & 0xff]", "sliceTables[7][(crc ^ *buf++) & 0x1ff]", X86),
    # The choice
    ("return hasHardware() ? pclmulChecksum(crc,", "return hasHardware() ? pclmulChecksum(~crc,", X86),
    ("CARRYLESS_MULTIPLICATION: return pmullChecksum(crc, buf, length)", "CARRYLESS_MULTIPLICATION: return pmullChecksum(crc, buf, length - 1)", ARM),
]  # fmt: skip

# These leave more of the work to what comes after, which does not change the result.
HARMLESS = [
    ("length >= 8; length -= 8, buf += 8) {\n    uint32_t low", "length > 8; length -= 8, buf += 8) {\n    uint32_t low", X86),
    ("  while (length >= 16) {", "  while (length > 16) {", X86),
    ("(uintptr_t)buf) & 7", "(uintptr_t)buf) & 3", ARM),
]  # fmt: skip


def is_proved(source, target):
    try:
        prove_target(source, target)
        return True
    except ProofError:
        return False


def constant_mistakes():
    """Every constant of the tables and the multiplications, with one bit of it flipped."""
    random = Random(32)
    x86 = SOURCE.index("defined(__x86_64__)")
    for match in re.finditer(r"0x([0-9a-f]{8,9})(?=U?L*[,}) ])", SOURCE):
        flipped = int(match[1], 16) ^ 1 << random.randrange(32)
        is_arm = SOURCE.index("fold128") < match.start() < x86
        source = f"{SOURCE[: match.start()]}{flipped:#x}{SOURCE[match.end() :]}"
        yield match[0], source, ARM if is_arm else X86


class ProofTests(unittest.TestCase):
    def check(self, cases, is_expected_to_pass):
        """Checks changes to the source, each given as its name, the source and a target."""
        names, sources, targets = zip(*cases, strict=True)
        with ProcessPoolExecutor() as pool:
            for name, result in zip(names, pool.map(is_proved, sources, targets), strict=True):
                with self.subTest(name):
                    self.assertEqual(result, is_expected_to_pass)

    def replacing(self, changes):
        for old, new, target in changes:
            self.assertEqual(SOURCE.count(old), 1, old)
            yield f"{old} -> {new}", SOURCE.replace(old, new), target

    def test_mistakes_are_found(self):
        self.check(list(self.replacing(MISTAKES)), False)

    def test_harmless_changes_are_proved(self):
        self.check(list(self.replacing(HARMLESS)), True)

    def test_every_constant_matters(self):
        cases = list(constant_mistakes())
        # Eight for each of eight tables, four for the multiplications on ARM and eight on x86.
        self.assertEqual(len(cases), 64 + 4 + 8)
        self.check(cases, False)

    def test_the_definition_is_that_of_zlib(self):
        random = Random(7)
        for length in range(64):
            crc, data = random.getrandbits(32), random.randbytes(length)
            bits = affine.constant(int.from_bytes(data, "little"), 8 * length)
            result = remainder(affine.invert(affine.constant(crc, 32)), bits)
            self.assertEqual(affine.to_int(affine.invert(result)), zlib.crc32(data, crc))


if __name__ == "__main__":
    unittest.main()
