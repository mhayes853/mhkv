"""What the CPU's instructions compute, from their manuals, and what the compiler's built-ins do."""

import affine
from affine import ProofError
from definition import remainder


def crc32_instruction(width):
    """CRC32B, CRC32H, CRC32W and CRC32X of the Arm Architecture Reference Manual. The compiler
    passes the first two their data in 32 bits."""

    def run(crc, data):
        return remainder(crc, data[:width])

    return run


def pclmulqdq(a, b, selection):
    """PCLMULQDQ of the Intel Software Developer's Manual: bit 0 of the immediate selects the half
    of the first operand, and bit 4 that of the second."""
    selection = affine.to_int(selection)
    return affine.carryless_multiply(half(a, selection & 1), half(b, selection >> 4 & 1))


def half(vector, index):
    return vector[64 * index : 64 * index + 64]


def copy(destination, source, length, is_volatile):
    length = affine.to_int(length)
    if destination.scaled or source.scaled:
        raise ProofError("an address depends on the data")
    # The source of a `memcpy` need not be aligned.
    value = source.target.load(source.offset, length, 1)
    destination.target.store(destination.offset, length, value)


def fill(destination, byte, length, is_volatile):
    length = affine.to_int(length)
    destination.target.store(destination.offset, length, byte * length)


def ignore(*arguments):
    """The start and end of a variable's lifetime."""


INTRINSICS = {
    "llvm.aarch64.crc32b": crc32_instruction(8),
    "llvm.aarch64.crc32h": crc32_instruction(16),
    "llvm.aarch64.crc32w": crc32_instruction(32),
    "llvm.aarch64.crc32x": crc32_instruction(64),
    "llvm.aarch64.neon.pmull64": affine.carryless_multiply,
    "llvm.x86.pclmulqdq": pclmulqdq,
    "llvm.memcpy.p0.p0.i32": copy,
    "llvm.memcpy.p0.p0.i64": copy,
    "llvm.memset.p0.i32": fill,
    "llvm.memset.p0.i64": fill,
    "llvm.lifetime.start.p0": ignore,
    "llvm.lifetime.end.p0": ignore,
}
