# The proof of the CRC-32

MMKV cannot read a store whose checksum is wrong, so `prove.py` proves that every way
[`crc32.c`](../../swift/Sources/CMHKVCrypto/crc32.c) computes one returns what zlib's `crc32` does:
for data of every length, with every content, continuing every checksum. It takes a few seconds, and
CI runs it.

```bash
Verification/CRC32/prove.py
cd Verification/CRC32 && python3 -m unittest test_prove
```

Both need Python 3.11 and clang. `CC` chooses which clang.

## What is proved

For 64-bit x86, 64-bit ARM on Linux and iOS, `arm64_32` on watchOS, WebAssembly and 32-bit ARM:

- `sliceRemainder`, `mhkv_crc32_portable`, `armv8Checksum`, `pmullChecksum` and `pclmulChecksum`
  return the checksum that `definition.py` defines, a bit at a time.
- `mhkv_crc32` does too, whichever of them it chooses.
- None of them reads outside of the data or a table, reads a variable that has not been set, takes
  the data to be aligned, or branches on what the data are.

## How

`crc32.c` itself is what is proved, not a model of it. clang compiles it to LLVM IR for each target,
and `machine.py` runs that on data of which nothing is known.

**Data.** Every step of a CRC-32 is an XOR of some of its input bits. `affine.py` keeps each bit as
the exact set of input bits it is the XOR of. Two different sets are different functions, so
comparing the sets of the code with those of the definition settles whether they agree for every
input. Nothing is sampled or approximated: an operation that is no XOR of its inputs, or an
instruction that is not known, fails the proof. A table lookup is one if the table is linear, which
is checked for all 256 entries.

**Lengths.** `induction.py` runs each length too short to be sure to reach a function's main loop on
its own. For all others it proves by induction that the state of the loop stands for the bytes read
so far: when the loop is entered, after another block from any state at all, and at the end, for each
number of bytes that can be left.

## What it relies on

- **The checker.** It is written for this file. `test_prove.py` breaks `crc32.c` in one place at a
  time, including every constant, and checks that the proof fails.
- **The definition.** It is short enough to read, and is compared with Python's own zlib.
- **What the CPU's instructions compute.** `intrinsics.py` has them from Arm's and Intel's manuals.
- **clang.** The proof is of what it writes before optimizing. The optimizer and what comes after it
  are not proved.

It does not prove that the CPU is asked correctly which instructions it has. The unit tests run the
compiled library on real CPUs, which is what checks these last three together.

AES and MD5 are not proved. They are MMKV's copies of OpenSSL's code, and are tested against
published vectors.

## Changing `crc32.c`

The proof finds the loops, their block sizes and the constants by itself. It needs to be told of a
new function, or of a change to which variables hold a loop's state: see the subjects in `prove.py`.
