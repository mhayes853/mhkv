"""Runs LLVM IR on unknown data.

Data are the bits of `affine.py`. Pointers and the number of bytes left are kept apart from data,
because the proof has to follow them exactly. Where the number of bytes is unknown, `Count` says how
many there are at least, and asking for more than it knows raises `Undecided`, which is how the
proof finds the loops.
"""

from dataclasses import dataclass, replace

import affine
import ir
from affine import ProofError


class Undecided(Exception):
    """Whether at least `bound` bytes are left is not known."""

    def __init__(self, bound):
        super().__init__(f"whether {bound} bytes are left is not known")
        self.bound = bound


@dataclass(frozen=True)
class Count:
    """What is left of an unknown number of bytes after `consumed`, which is at least `minimum`."""

    consumed: int
    minimum: int

    def minus(self, amount):
        if amount > self.minimum:
            raise ProofError("the number of bytes left could go below zero")
        return Count(self.consumed + amount, self.minimum - amount)

    def is_at_least(self, bound):
        if self.minimum >= bound:
            return True
        raise Undecided(bound)


@dataclass(frozen=True)
class Pointer:
    """An address in `target`. `scaled` are unknown numbers times a size, added to `offset`."""

    target: object
    offset: int = 0
    scaled: tuple = ()


class Local:
    """A variable. Each byte is eight bits, or a pointer or count that starts at it."""

    def __init__(self, name, size):
        self.name = name
        self.size = size
        self.data = {}
        self.whole = {}

    def check(self, offset, size):
        if offset < 0 or offset + size > self.size:
            raise ProofError(f"an access outside of {self.name}")

    def load(self, offset, size, alignment):
        self.check(offset, size)
        if offset in self.whole:
            value, stored_size = self.whole[offset]
            if size != stored_size:
                raise ProofError(f"part of a pointer or count in {self.name} is read")
            return value
        try:
            return tuple(bit for i in range(offset, offset + size) for bit in self.data[i])
        except KeyError:
            raise ProofError(f"{self.name} is read before it is written") from None

    def store(self, offset, size, value):
        self.check(offset, size)
        for start, (_, stored_size) in list(self.whole.items()):
            if start < offset + size and offset < start + stored_size:
                del self.whole[start]
        for i in range(offset, offset + size):
            self.data.pop(i, None)
        if isinstance(value, tuple):
            for i in range(size):
                self.data[offset + i] = value[8 * i : 8 * i + 8]
        else:
            self.whole[offset] = (value, size)

    def contents(self):
        return dict(self.data), dict(self.whole)


class Input:
    """The bytes a checksum is taken of, none of which are known.

    `length` is how many there are, and `misalignment` how far the first is past a multiple of 8, or
    None where nothing is known of that.
    """

    def __init__(self, unknowns, length, misalignment=None):
        self._unknowns = unknowns
        self._bytes = {}
        self.length = length
        self.misalignment = misalignment

    def load(self, offset, size, alignment):
        certain = self.length.minimum if isinstance(self.length, Count) else self.length
        if offset < 0 or offset + size > certain:
            raise ProofError("a read outside of the data")
        if alignment != 1:
            raise ProofError("a read that takes the data to be aligned")
        return tuple(bit for i in range(offset, offset + size) for bit in self._byte(i))

    def _byte(self, index):
        if index not in self._bytes:
            self._bytes[index] = self._unknowns.fresh(8)
        return self._bytes[index]

    def store(self, offset, size, value):
        raise ProofError("the data is written to")


class Table:
    """A constant array, which can be read at an unknown index."""

    def __init__(self, type_, literal):
        self._element = type_
        while isinstance(self._element, ir.Sequence):
            self._element = self._element.element
        self._entries = list(flatten(literal.value))
        self.size = size_of(type_, 0)
        if len(self._entries) * size_of(self._element, 0) != self.size:
            raise ProofError("a constant is not written out in full")

    def load(self, offset, size, alignment):
        width = size_of(self._element, 0)
        if size != width or offset % width or not 0 <= offset <= self.size - width:
            raise ProofError("an access outside of a table")
        return affine.constant(self._entries[offset // width], 8 * width)

    def store(self, offset, size, value):
        raise ProofError("a constant is written to")


def flatten(value):
    if not isinstance(value, tuple):
        yield value
        return
    for element in value:
        yield from flatten(element)


def width_of(type_, pointer_width):
    if isinstance(type_, ir.Integer):
        return type_.width
    if isinstance(type_, ir.PointerType):
        return pointer_width
    if isinstance(type_, ir.Sequence):
        return type_.count * width_of(type_.element, pointer_width)
    raise ProofError(f"the size of {type_} is not known")


def size_of(type_, pointer_width):
    return (width_of(type_, pointer_width) + 7) // 8


@dataclass
class Returned:
    value: object


@dataclass
class Arrived:
    """The run came back to the block it was to stop at."""


class Frame:
    """A function being run."""

    def __init__(self, machine, function, arguments):
        self.machine = machine
        self.function = function
        self.registers = {}
        self.locals = {}
        self.block = function.entry
        self.previous = None
        for (_, name), argument in zip(function.parameters, arguments, strict=True):
            self.registers[name] = argument

    def run(self, stop_at=None):
        while True:
            for instruction in self.function.blocks[self.block]:
                outcome = self._step(instruction)
                if isinstance(outcome, Returned):
                    return outcome
                if outcome is not None:
                    self.previous, self.block = self.block, outcome
                    break
            else:
                raise ProofError(f"{self.block} does not end")
            if self.block == stop_at:
                return Arrived()

    def _step(self, instruction):
        run = OPERATIONS.get(instruction.opcode)
        try:
            if run is None:
                raise ProofError("an instruction this does not know")
            result = run(self, **instruction.operands)
        except ProofError as error:
            error.add_note(f"in {self.function.name}: {instruction.text}")
            raise
        if instruction.opcode in CONTROL_FLOW:
            return result
        if instruction.opcode == "alloca":
            result.target.name = instruction.result
            self.locals[instruction.result] = result.target
        if instruction.result is not None:
            self.registers[instruction.result] = result
        return None

    # Operands

    def value(self, operand, type_):
        return VALUES[type(operand)](self, operand, type_)

    def data(self, operand, type_):
        value = self.value(operand, type_)
        if not isinstance(value, tuple):
            raise ProofError("a pointer or an unknown length is used as data")
        return value

    def pointer(self, operand):
        value = self.value(operand, ir.PointerType())
        if not isinstance(value, Pointer):
            raise ProofError("data is used as a pointer")
        return value

    def width(self, type_):
        return width_of(type_, self.machine.module.pointer_width)

    def size(self, type_):
        return size_of(type_, self.machine.module.pointer_width)

    def address(self, address):
        pointer = self.pointer(address.base)
        type_ = address.element
        for position, (index_type, index) in enumerate(address.indices):
            index = self.data(index, index_type)
            if position:
                if isinstance(type_, ir.Named):
                    if affine.to_int(index) != 0:
                        raise ProofError("a member other than the first")
                    # A structure's first member is where the structure is, and nothing follows.
                    continue
                type_ = type_.element
            if affine.is_constant(index):
                if isinstance(type_, ir.Named) and affine.to_int(index) == 0:
                    continue
                offset = signed(affine.to_int(index), len(index)) * self.size(type_)
                pointer = replace(pointer, offset=pointer.offset + offset)
            else:
                pointer = replace(pointer, scaled=(*pointer.scaled, (index, self.size(type_))))
        return pointer

    def load(self, pointer, size, alignment):
        if not pointer.scaled:
            return pointer.target.load(pointer.offset, size, alignment)
        if not isinstance(pointer.target, Table) or len(pointer.scaled) != 1:
            raise ProofError("an address depends on the data")
        index, scale = pointer.scaled[0]
        return affine.look_up(
            lambda i: pointer.target.load(pointer.offset + i * scale, size, alignment), index
        )


def signed(value, width):
    return value - (1 << width) if value >> (width - 1) else value


def literal_value(frame, operand, type_):
    if isinstance(operand.value, tuple):
        width = frame.width(type_.element)
        return tuple(bit for v in operand.value for bit in affine.constant(v, width))
    return affine.constant(operand.value, frame.width(type_))


def register_value(frame, operand, type_):
    if operand.name not in frame.registers:
        raise ProofError(f"%{operand.name} is not known here")
    return frame.registers[operand.name]


def global_value(frame, operand, type_):
    if operand.name not in frame.machine.tables:
        raise ProofError(f"@{operand.name} is not a constant")
    return Pointer(frame.machine.tables[operand.name])


def undefined_value(frame, operand, type_):
    raise ProofError("an undefined value is used")


VALUES = {
    ir.Literal: literal_value,
    ir.Register: register_value,
    ir.Global: global_value,
    ir.Undefined: undefined_value,
    ir.ElementAddress: lambda frame, operand, type_: frame.address(operand),
}


# Instructions


def bitwise(operation):
    def run(frame, type, left, right):
        return operation(frame.data(left, type), frame.data(right, type))

    return run


def shift(operation):
    def run(frame, type, left, right):
        return operation(frame.data(left, type), affine.to_int(frame.data(right, type)))

    return run


def arithmetic(operation):
    def run(frame, type, left, right):
        a, b = frame.data(left, type), frame.data(right, type)
        return affine.constant(operation(affine.to_int(a), affine.to_int(b)), frame.width(type))

    return run


def subtract(frame, type, left, right):
    a, b = frame.value(left, type), frame.value(right, type)
    if isinstance(a, Count):
        return a.minus(affine.to_int(b))
    if isinstance(b, Misaligned):
        # Only the bits below the alignment are known, so only those are kept.
        return Misaligned((affine.to_int(a) - b.remainder) % 8)
    return affine.constant(affine.to_int(a) - affine.to_int(b), frame.width(type))


@dataclass(frozen=True)
class Misaligned:
    """An address as a number, of which only the remainder of dividing it by 8 is known."""

    remainder: int


def bitwise_and(frame, type, left, right):
    a, b = frame.value(left, type), frame.value(right, type)
    if isinstance(a, Misaligned):
        mask = affine.to_int(b)
        if mask > 7:
            raise ProofError("an address is needed more exactly than it is known")
        return affine.constant(a.remainder & mask, frame.width(type))
    return affine.and_(frame.data(left, type), frame.data(right, type))


def compare(frame, predicate, type, left, right):
    a, b = frame.value(left, type), frame.value(right, type)
    width = frame.width(type)
    b = affine.to_int(b)
    if isinstance(a, Count):
        outcome = COUNT_PREDICATES[predicate](a, b)
    else:
        a = affine.to_int(a)
        if predicate.startswith("s"):
            a, b = signed(a, width), signed(b, width)
        outcome = PREDICATES[predicate[-2:]](a, b)
    return (int(outcome),)


PREDICATES = {
    "eq": lambda a, b: a == b,
    "ne": lambda a, b: a != b,
    "lt": lambda a, b: a < b,
    "le": lambda a, b: a <= b,
    "gt": lambda a, b: a > b,
    "ge": lambda a, b: a >= b,
}


def differs(count, value):
    # The number is only ever compared with one below what it is known to be at least.
    return count.is_at_least(value + 1)


COUNT_PREDICATES = {
    "eq": lambda a, b: not differs(a, b),
    "ne": differs,
    "ult": lambda a, b: not a.is_at_least(b),
    "ule": lambda a, b: not a.is_at_least(b + 1),
    "ugt": lambda a, b: a.is_at_least(b + 1),
    "uge": lambda a, b: a.is_at_least(b),
}


def zero_extend(frame, source, value, type):
    value = frame.data(value, source)
    return value + affine.constant(0, frame.width(type) - len(value))


def sign_extend(frame, source, value, type):
    value = frame.data(value, source)
    return value + (value[-1],) * (frame.width(type) - len(value))


def truncate(frame, source, value, type):
    return frame.data(value, source)[: frame.width(type)]


def pointer_to_integer(frame, source, value, type):
    pointer = frame.pointer(value)
    if not isinstance(pointer.target, Input) or pointer.target.misalignment is None:
        raise ProofError("the number of an address that nothing is known of")
    return Misaligned((pointer.target.misalignment + pointer.offset) % 8)


def allocate(frame, type):
    return Pointer(Local("", frame.size(type)))


def load(frame, type, address, alignment):
    value = frame.load(frame.pointer(address), frame.size(type), alignment)
    return value[: frame.width(type)] if isinstance(value, tuple) else value


def store(frame, type, value, address, alignment):
    pointer = frame.pointer(address)
    if pointer.scaled:
        raise ProofError("an address depends on the data")
    pointer.target.store(pointer.offset, frame.size(type), frame.value(value, type))


def branch(frame, condition, targets):
    if condition is None:
        return targets[0]
    return targets[0 if affine.to_int(frame.data(condition, ir.Integer(1))) else 1]


def switch(frame, value, default, cases):
    return cases.get(affine.to_int(frame.data(value, ir.Integer(32))), default)


def join(frame, type, incoming):
    return frame.value(incoming[frame.previous], type)


def return_(frame, type, value):
    return Returned(frame.value(value, type))


def element_range(frame, type, index):
    width = frame.width(type.element)
    index = affine.to_int(index)
    if index >= type.count:
        raise ProofError("an element outside of a vector")
    return index * width, (index + 1) * width


def extract_element(frame, values):
    (type_, vector), (index_type, index) = values
    start, end = element_range(frame, type_, frame.data(index, index_type))
    return frame.data(vector, type_)[start:end]


def insert_element(frame, values):
    (type_, vector), (element_type, element), (index_type, index) = values
    start, end = element_range(frame, type_, frame.data(index, index_type))
    if isinstance(vector, ir.Undefined):
        old = (POISON,) * frame.width(type_)
    else:
        old = frame.data(vector, type_)
    return old[:start] + frame.data(element, element_type) + old[end:]


class Poison:
    """A bit of a vector that has not been set yet, which can be moved but not computed with."""

    def _use(self, other):
        raise ProofError("an undefined value is used")

    __xor__ = __rxor__ = __le__ = __gt__ = _use


POISON = Poison()


def shuffle(frame, values):
    (type_, first), (_, second), (mask_type, mask) = values
    width = frame.width(type_.element)
    source = frame.data(first, type_) + frame.data(second, type_)
    indices = mask.value if isinstance(mask.value, tuple) else (mask.value,) * mask_type.count
    return tuple(bit for i in indices for bit in source[i * width : (i + 1) * width])


def call(frame, type, callee, arguments):
    values = [frame.value(value, type_) for type_, value in arguments]
    return frame.machine.call(callee, values)


CONTROL_FLOW = {"br", "switch", "ret"}

OPERATIONS = {
    "add": arithmetic(lambda a, b: a + b),
    "sub": subtract,
    "mul": arithmetic(lambda a, b: a * b),
    "and": bitwise_and,
    "xor": bitwise(affine.xor),
    "shl": shift(affine.shift_left),
    "lshr": shift(affine.shift_right),
    "icmp": compare,
    "zext": zero_extend,
    "sext": sign_extend,
    "trunc": truncate,
    "bitcast": lambda frame, source, value, type: frame.data(value, source),
    "ptrtoint": pointer_to_integer,
    "alloca": allocate,
    "load": load,
    "store": store,
    "getelementptr": lambda frame, address: frame.address(address),
    "br": branch,
    "switch": switch,
    "phi": join,
    "ret": return_,
    "call": call,
    "extractelement": extract_element,
    "insertelement": insert_element,
    "shufflevector": shuffle,
}


class Machine:
    """A module, and what stands in for the functions the proof does not run."""

    def __init__(self, module, replacements):
        self.module = module
        self.replacements = replacements
        self.tables = {name: Table(*value) for name, value in module.constants.items()}

    def frame(self, name, arguments):
        return Frame(self, self.module.functions[name], arguments)

    def call(self, name, arguments):
        if name in self.replacements:
            return self.replacements[name](*arguments)
        if name not in self.module.functions:
            raise ProofError(f"a call to {name}, which is not known")
        try:
            return self.frame(name, arguments).run().value
        except Undecided as error:
            raise ProofError(f"{name} loops over an unknown length, and is not proved") from error
