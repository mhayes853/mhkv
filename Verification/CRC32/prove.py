#!/usr/bin/env python3
"""Proves that every way `crc32.c` computes a CRC-32 is the one zlib defines. See README.md."""

import argparse
import os
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import affine
from affine import ProofError
from induction import Loop, Proof, Subject, folded_data, running_remainder
from ir import read_module

HERE = Path(__file__).resolve().parent
LIBRARY = HERE.parents[1] / "swift/Sources/CMHKVCrypto"

TABLES = (
    Subject("sliceRemainder", Loop(("crc.addr",), running_remainder), inverts=False),
)


@dataclass(frozen=True)
class Target:
    """A CPU, the functions that only it has, and what its `choice` of one can return."""

    triple: str
    subjects: tuple = ()
    choice: str | None = None
    outcomes: tuple = ()


X86 = (
    Subject("pclmulChecksum", Loop(("x0", "x1", "x2", "x3"), folded_data), shortest_looping=64),
)
ARM = (
    Subject(
        "armv8Checksum",
        Loop(("crc.addr",), running_remainder),
        # As many bytes as it can take to get to a multiple of 8.
        shortest_looping=7,
        misalignments=tuple(range(8)),
    ),
    Subject("pmullChecksum", Loop(("lanes",), folded_data), shortest_looping=128),
)
# UNCHECKED, CRC32_INSTRUCTIONS, CARRYLESS_MULTIPLICATION and TABLES.
ARM_OUTCOMES = tuple(affine.constant(i, 32) for i in range(4))

TARGETS = (
    Target(
        "x86_64-unknown-linux-gnu",
        X86,
        "hasHardware",
        tuple(affine.constant(i, 1) for i in range(2)),
    ),
    Target("aarch64-unknown-linux-gnu", ARM, "hardware", ARM_OUTCOMES),
    Target("arm64-apple-ios16.0", ARM, "hardware", ARM_OUTCOMES),
    # Apple Watch Series 4 to 8, whose pointers are 32 bits wide.
    Target("arm64_32-apple-watchos9.0", ARM, "hardware", ARM_OUTCOMES),
    Target("wasm32-unknown-wasi"),
    Target("armv7-unknown-linux-gnueabihf"),
)


def compile_ir(source, triple):
    """The IR as clang first writes it, before anything is optimized."""
    command = [
        os.environ.get("CC", "clang"), "-target", triple, "-O1", "-Xclang", "-disable-llvm-passes",
        "-fno-discard-value-names", "-ffreestanding", "-nostdlibinc", "-isystem", HERE / "Headers",
        "-I", LIBRARY / "include", "-S", "-emit-llvm", "-x", "c", "-", "-o", "-",
    ]  # fmt: skip
    return subprocess.run(command, input=source, text=True, check=True, stdout=subprocess.PIPE).stdout


def prove_target(source, target):
    """Proves every function of a target, and returns what it proved."""
    proof = Proof(read_module(compile_ir(source, target.triple)))
    proved = [f"{s.name}, {proof.prove(s)} bytes at a time" for s in TABLES]
    proof.prove_wrapper("mhkv_crc32_portable")
    proved.append("mhkv_crc32_portable")
    proved += [f"{s.name}, {proof.prove(s)} bytes at a time" for s in target.subjects]
    if target.choice:
        proof.prove_choice("mhkv_crc32", target.choice, target.outcomes)
    else:
        proof.prove_wrapper("mhkv_crc32")
    return [*proved, "mhkv_crc32"]


def report(source, target):
    """Whether a target is proved, and what to say of it."""
    try:
        return True, [target.triple, *(f"  proved {name}" for name in prove_target(source, target))]
    except ProofError as error:
        notes = getattr(error, "__notes__", [])
        return False, [target.triple, f"  NOT PROVED: {error}", *(f"    {n}" for n in notes)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="?", type=Path, default=LIBRARY / "crc32.c")
    source = parser.parse_args().source.read_text()
    with ProcessPoolExecutor() as pool:
        results = list(pool.map(report, [source] * len(TARGETS), TARGETS))
    for _, lines in results:
        print("\n".join(lines))
    sys.exit(0 if all(proved for proved, _ in results) else 1)


if __name__ == "__main__":
    main()
