"""Proves that a function computes the CRC-32 for every length, checksum and content of the data.

The function goes through the data in one main loop, a block at a time for as long as at least B
bytes are left, and does what remains after it. Lengths too short to be sure to reach the loop are each run on their own. For all
others the proof is by induction over the loop:

- Entry: on the way to the loop, its state comes to stand for the bytes read so far. That is, the
  definition's remainder of the state is the remainder of those bytes.
- Step: if that holds before a block, from any state at all, it holds after it.
- Exit: from any state, with each of 0 to B - 1 bytes left, the function returns the checksum.

A state "stands for" bytes in a way that depends on the function, which `Loop.remainder` gives.
"""

from dataclasses import dataclass
from typing import Callable

import affine
import definition
from affine import ProofError, Unknowns
from intrinsics import INTRINSICS
from machine import Arrived, Count, Input, Machine, Pointer, Undecided


@dataclass(frozen=True)
class Loop:
    """The main loop of a function: the variables that hold its state, and the remainder of the
    bytes that a state stands for."""

    state: tuple
    remainder: Callable


def running_remainder(state):
    """The state is the remainder itself."""
    return state


def folded_data(state):
    """The state is data that has the same remainder as what was read."""
    return definition.remainder(affine.constant(0, 32), state)


@dataclass(frozen=True)
class Subject:
    """A function to prove.

    `inverts` is whether it inverts the checksum before and after, as zlib's `crc32` does. Every
    length below `shortest_looping` is run on its own. `misalignments` are the remainders of
    dividing the address of the data by 8 that need telling apart.
    """

    name: str
    loop: Loop
    inverts: bool = True
    shortest_looping: int = 0
    misalignments: tuple = (None,)

    def start(self, crc):
        return affine.invert(crc) if self.inverts else crc

    end = start


class Proof:
    """Proofs about one module. A function that has been proved is not run again where another
    calls it: its result is what it was proved to return."""

    def __init__(self, module):
        self._module = module
        self._replacements = dict(INTRINSICS)
        self._start_over()

    def _start_over(self):
        """Forgets the unknowns of the last run. Nothing made of them is used in another."""
        self._unknowns = Unknowns()
        self._unknown_remainders = {}

    def prove(self, subject):
        """Proves `subject`, and returns how many bytes its loop needs to go on."""
        headers = []
        for misalignment in subject.misalignments:
            for length in range(subject.shortest_looping):
                self._check_whole(subject, length, misalignment)
            headers.append(self._check_entry(subject, misalignment))
        bound = self._check_loop(subject, headers)
        self._replacements[subject.name] = self._as_proved(subject)
        return bound

    def prove_wrapper(self, name):
        """Proves `name`, which leaves the data to a function proved before, and lets others that
        call it rely on that."""
        self._check_wrapper(name, self._replacements)
        self._replacements[name] = self._as_proved(Subject(name, loop=None))

    def prove_choice(self, name, choice, outcomes):
        """Proves `name`, which leaves the data to one of the functions proved before, whichever of
        `outcomes` the function `choice` returns."""
        for outcome in outcomes:
            self._check_wrapper(
                name, {**self._replacements, choice: lambda outcome=outcome: outcome}
            )

    def _check_wrapper(self, name, replacements):
        for length in (0, Count(0, 1)):
            self._start_over()
            crc = self._unknowns.fresh(32)
            data = Input(self._unknowns, length)
            frame = self._frame(name, crc, data, replacements)
            remainder = self._remainder(affine.invert(crc), Pointer(data), length)
            require(
                frame.run().value == affine.invert(remainder), f"{name} returns another checksum"
            )

    def _frame(self, name, crc, data, replacements=None):
        machine = Machine(self._module, replacements or self._replacements)
        return machine.frame(name, [crc, Pointer(data), self._length(data.length)])

    def _length(self, length):
        if isinstance(length, Count):
            return length
        return affine.constant(length, self._module.pointer_width)

    def _remainder(self, crc, pointer, length):
        """The definition's remainder. Over an unknown length it is an unknown number, the same one
        whenever it is asked for the same."""
        if not isinstance(length, Count):
            data = pointer.target.load(pointer.offset, length, 1) if length else ()
            return definition.remainder(crc, data)
        key = (crc, pointer, length)
        if key not in self._unknown_remainders:
            self._unknown_remainders[key] = self._unknowns.fresh(32)
        return self._unknown_remainders[key]

    def _as_proved(self, subject):
        def call(crc, pointer, length):
            if pointer.scaled:
                raise ProofError("an address depends on the data")
            if isinstance(length, Count):
                check_reaches_the_end(pointer, length)
            else:
                length = affine.to_int(length)
            return subject.end(self._remainder(subject.start(crc), pointer, length))

        return call

    def _check_whole(self, subject, length, misalignment):
        self._start_over()
        crc = self._unknowns.fresh(32)
        data = Input(self._unknowns, length, misalignment)
        result = self._frame(subject.name, crc, data).run().value
        expected = subject.end(self._remainder(subject.start(crc), Pointer(data), length))
        require(result == expected, f"{subject.name} returns another checksum of {length} bytes")

    def _check_entry(self, subject, misalignment):
        self._start_over()
        crc = self._unknowns.fresh(32)
        data = Input(self._unknowns, Count(0, subject.shortest_looping), misalignment)
        frame = self._frame(subject.name, crc, data)
        bound = run_to_loop(frame, subject)
        consumed = position(frame, data).consumed
        require(
            subject.loop.remainder(read_state(frame, subject.loop))
            == self._remainder(subject.start(crc), Pointer(data), consumed),
            f"{subject.name} enters its loop with another checksum",
        )
        return Header(frame, bound)

    def _check_loop(self, subject, headers):
        header = headers[0]
        for other in headers[1:]:
            require(
                (other.block, other.bound) == (header.block, header.bound),
                f"{subject.name} has more than one main loop",
            )

        # What is constant in the loop is found by assuming it of everything, and dropping what a
        # block changes until nothing more changes.
        constants = common_constants(headers, subject.loop)
        while True:
            changed = self._check_step(subject, header, constants)
            if not changed:
                break
            constants = {key: value for key, value in constants.items() if key not in changed}

        for length in range(header.bound):
            frame, data, before = self._at_loop(subject, header, constants, length)
            result = frame.run().value
            expected = subject.end(self._remainder(before, Pointer(data), length))
            require(
                result == expected,
                f"{subject.name} returns another checksum with {length} bytes left after its loop",
            )
        return header.bound

    def _check_step(self, subject, header, constants):
        """Checks a block, and returns the constants that it changes."""
        length = Count(0, header.bound)
        frame, data, before = self._at_loop(subject, header, constants, length)
        require(
            isinstance(frame.run(stop_at=header.block), Arrived),
            f"{subject.name} returns from within its loop",
        )
        # Every block brings the end nearer, which is what the induction is over.
        consumed = position(frame, data).consumed
        require(consumed > 0, f"{subject.name} does not end its loop")
        require(
            subject.loop.remainder(read_state(frame, subject.loop))
            == self._remainder(before, Pointer(data), consumed),
            f"{subject.name} changes the checksum in its loop",
        )
        after = constant_bytes(frame, subject.loop)
        return {key for key, value in constants.items() if after.get(key) != value}

    def _at_loop(self, subject, header, constants, length):
        """The function as it comes to its loop with `length` bytes left. Its state can be anything,
        and only `constants` are known of the rest. Also returns the data left, and the remainder
        of the bytes the state stands for."""
        self._start_over()
        data = Input(self._unknowns, length)
        frame = self._frame(subject.name, affine.constant(0, 32), data)
        frame.registers = {}
        frame.block = header.block
        for name, variable in header.locals.items():
            local = type(variable)(name, variable.size)
            frame.locals[name] = local
            frame.registers[name] = Pointer(local)
        for (name, offset), value in constants.items():
            frame.locals[name].store(offset, 1, value)

        pointer_size = self._module.pointer_width // 8
        frame.locals[DATA].store(0, pointer_size, Pointer(data))
        frame.locals[LENGTH].store(0, pointer_size, self._length(length))
        for name in subject.loop.state:
            size = frame.locals[name].size
            frame.locals[name].store(0, size, self._unknowns.fresh(8 * size))
        return frame, data, subject.loop.remainder(read_state(frame, subject.loop))


# The variables of a function's parameters `buf` and `length`.
DATA = "buf.addr"
LENGTH = "length.addr"


class Header:
    """The start of a main loop, as a run came to it, which goes on while `bound` bytes are left."""

    def __init__(self, frame, bound):
        self.block = frame.block
        self.bound = bound
        self.frame = frame
        self.locals = frame.locals


def require(condition, failure):
    if not condition:
        raise ProofError(failure)


def run_to_loop(frame, subject):
    """Runs a function on an unknown length until going on depends on it, which is where its main
    loop starts, and returns how many bytes it needs to go on."""
    try:
        frame.run()
    except Undecided as undecided:
        # The loop is entered again at the start of the block, so that must not have done anything.
        effects = {i.opcode for i in frame.function.blocks[frame.block]} - {"load", "icmp", "br"}
        require(not effects, f"{subject.name} changes something before it checks the length")
        return undecided.bound
    raise ProofError(f"{subject.name} has no main loop")


def position(frame, data):
    """What is left of the data, which a function's pointer and its length agree on."""
    size = frame.machine.module.pointer_width // 8
    pointer = frame.locals[DATA].load(0, size, None)
    length = frame.locals[LENGTH].load(0, size, None)
    require(isinstance(pointer, Pointer) and isinstance(length, Count), "the position is not known")
    require(pointer == Pointer(data, length.consumed), "the pointer and the length disagree")
    return length


def check_reaches_the_end(pointer, length):
    """An unknown length is only ever that of all the data from a pointer on."""
    require(isinstance(pointer.target, Input), "a length that is not that of the data")
    require(pointer.offset == length.consumed, "the pointer and the length disagree")


def read_state(frame, loop):
    return tuple(
        bit for name in loop.state for bit in frame.locals[name].load(0, frame.locals[name].size, None)
    )


def constant_bytes(frame, loop):
    """The bytes of the variables that are known, other than those of the loop's state."""
    return {
        (name, offset): bits
        for name, variable in frame.locals.items()
        if name not in loop.state
        for offset, bits in variable.data.items()
        if affine.is_constant(bits)
    }


def common_constants(headers, loop):
    first, *others = [constant_bytes(header.frame, loop) for header in headers]
    return {k: v for k, v in first.items() if all(other.get(k) == v for other in others)}
