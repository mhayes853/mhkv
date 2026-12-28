"""Reads the textual LLVM IR clang writes for `crc32.c`, as far as that file needs it.

What this does not know is an error, never skipped, except for the attributes and metadata listed
here, none of which changes what an instruction computes.
"""

import re
from dataclasses import dataclass, field

from affine import ProofError

TOKEN = re.compile(
    r"""\s*(?:
      (?P<comment>;.*)
    | (?P<token>
        c?"[^"]*"
      | [%@](?:"[^"]*"|[\w.$-]+)
      | !\w[\w.]*(?:\([^)]*\))? | !(?=\{)
      | \#\d+
      | -?\d+
      | [A-Za-z_][\w.]*
      | \.\.\.
      | [(){}\[\]<>,=*:!]
      )
    )""",
    re.VERBOSE,
)

# Promises about a value that can only make behaviour undefined, and calling conventions.
IGNORED = {
    "noundef", "nonnull", "zeroext", "signext", "inbounds", "nuw", "nsw", "nneg", "exact", "disjoint",
    "tail", "notail", "internal", "dso_local", "hidden", "local_unnamed_addr", "unnamed_addr",
    "fastcc", "nocapture", "readonly", "writeonly", "immarg", "returned", "noalias",
}  # fmt: skip


@dataclass(frozen=True)
class Integer:
    width: int


@dataclass(frozen=True)
class PointerType:
    pass


@dataclass(frozen=True)
class Sequence:
    """An array or a vector."""

    count: int
    element: object


@dataclass(frozen=True)
class Named:
    """A structure, of which only the address of the first member is ever taken."""

    name: str


@dataclass(frozen=True)
class Void:
    pass


@dataclass(frozen=True)
class Register:
    name: str


@dataclass(frozen=True)
class Global:
    name: str


@dataclass(frozen=True)
class Literal:
    """A number, or a list of literals for an array or a vector."""

    value: object


@dataclass(frozen=True)
class Undefined:
    pass


@dataclass(frozen=True)
class ElementAddress:
    element: object
    base: object
    indices: tuple


@dataclass
class Instruction:
    opcode: str
    result: str | None
    operands: dict
    text: str


@dataclass
class Function:
    name: str
    parameters: list
    blocks: dict = field(default_factory=dict)
    entry: str = "entry"


@dataclass
class Module:
    pointer_width: int
    functions: dict
    constants: dict


class Reader:
    def __init__(self, text):
        self.text = text.strip()
        self.tokens = []
        position = 0
        text = text.rstrip()
        while position < len(text):
            match = TOKEN.match(text, position)
            if not match:
                raise ProofError(f"cannot read the IR: {text[position:]!r}")
            if match["token"]:
                self.tokens.append(match["token"])
            position = match.end()
        self.position = 0

    def peek(self):
        while self.position < len(self.tokens) and self.tokens[self.position] in IGNORED:
            self.position += 1
        return self.tokens[self.position] if self.position < len(self.tokens) else None

    def next(self):
        token = self.peek()
        if token is None:
            raise ProofError(f"the IR ends early: {self.text}")
        self.position += 1
        return token

    def accept(self, token):
        if self.peek() != token:
            return False
        self.position += 1
        return True

    def expect(self, token):
        if not self.accept(token):
            raise ProofError(f"expected {token!r}, not {self.peek()!r}: {self.text}")

    def integer(self):
        return int(self.next())

    def finish(self):
        """What may follow an instruction is its alignment, attributes and metadata."""
        rest = self.tokens[self.position :]
        while rest:
            if rest[0] == "," and len(rest) > 1 and rest[1].startswith("!"):
                rest = rest[3:]
            elif rest[0].startswith("#"):
                rest = rest[1:]
            else:
                raise ProofError(f"cannot read {' '.join(rest)!r}: {self.text}")

    def alignment(self):
        if self.peek() == "," and self.tokens[self.position + 1] == "align":
            self.position += 2
            return self.integer()
        return None

    def type(self):
        token = self.next()
        if token == "ptr":
            return PointerType()
        if token == "void":
            return Void()
        if re.fullmatch(r"i\d+", token):
            return Integer(int(token[1:]))
        if token in "[<":
            count = self.integer()
            self.expect("x")
            element = self.type()
            self.expect({"[": "]", "<": ">"}[token])
            return Sequence(count, element)
        if token.startswith("%"):
            return Named(token[1:])
        raise ProofError(f"an unknown type {token!r}: {self.text}")

    def value(self):
        token = self.next()
        if token.startswith("%"):
            return Register(token[1:])
        if token.startswith("@"):
            return Global(token[1:])
        if token in ("poison", "undef"):
            return Undefined()
        if token in ("zeroinitializer", "false"):
            return Literal(0)
        if token == "true":
            return Literal(1)
        if token in "[<":
            return Literal(tuple(self._elements({"[": "]", "<": ">"}[token])))
        if token == "getelementptr":
            self.expect("(")
            address = self.element_address()
            self.expect(")")
            return address
        if re.fullmatch(r"-?\d+", token):
            return Literal(int(token))
        raise ProofError(f"an unknown value {token!r}: {self.text}")

    def _elements(self, end):
        while not self.accept(end):
            _, element = self.argument()
            if not isinstance(element, Literal):
                raise ProofError(f"an element that is not a number: {self.text}")
            yield element.value
            self.accept(",")

    def argument(self):
        type_ = self.type()
        if self.accept("align"):
            self.integer()
        return type_, self.value()

    def element_address(self):
        element = self.type()
        self.expect(",")
        self.expect("ptr")
        base = self.value()
        indices = []
        while self.peek() == "," and not self.tokens[self.position + 1].startswith("!"):
            self.next()
            indices.append(self.argument())
        return ElementAddress(element, base, tuple(indices))


def read_binary(reader):
    type_ = reader.type()
    left = reader.value()
    reader.expect(",")
    return {"type": type_, "left": left, "right": reader.value()}


def read_comparison(reader):
    return {"predicate": reader.next(), **read_binary(reader)}


def read_conversion(reader):
    source, value = reader.argument()
    reader.expect("to")
    return {"source": source, "value": value, "type": reader.type()}


def read_allocation(reader):
    type_ = reader.type()
    reader.alignment()
    return {"type": type_}


def read_load(reader):
    type_ = reader.type()
    reader.expect(",")
    reader.expect("ptr")
    return {"type": type_, "address": reader.value(), "alignment": reader.alignment()}


def read_store(reader):
    type_, value = reader.argument()
    reader.expect(",")
    reader.expect("ptr")
    address = reader.value()
    return {"type": type_, "value": value, "address": address, "alignment": reader.alignment()}


def read_address(reader):
    return {"address": reader.element_address()}


def read_branch(reader):
    if reader.accept("label"):
        return {"condition": None, "targets": (reader.next()[1:],)}
    condition = reader.argument()[1]
    targets = []
    while reader.peek() == "," and reader.tokens[reader.position + 1] == "label":
        reader.next()
        reader.next()
        targets.append(reader.next()[1:])
    return {"condition": condition, "targets": tuple(targets)}


def read_switch(reader):
    _, value = reader.argument()
    reader.expect(",")
    reader.expect("label")
    default = reader.next()[1:]
    reader.expect("[")
    cases = {}
    while not reader.accept("]"):
        _, case = reader.argument()
        reader.expect(",")
        reader.expect("label")
        cases[case.value] = reader.next()[1:]
    return {"value": value, "default": default, "cases": cases}


def read_phi(reader):
    type_ = reader.type()
    incoming = {}
    while True:
        reader.expect("[")
        value = reader.value()
        reader.expect(",")
        incoming[reader.next()[1:]] = value
        reader.expect("]")
        if not reader.accept(","):
            return {"type": type_, "incoming": incoming}


def read_call(reader):
    type_ = reader.type()
    callee = reader.next()[1:]
    reader.expect("(")
    arguments = []
    while not reader.accept(")"):
        arguments.append(reader.argument())
        reader.accept(",")
    return {"type": type_, "callee": callee, "arguments": arguments}


def read_return(reader):
    type_, value = reader.argument()
    return {"type": type_, "value": value}


def read_values(count):
    def read(reader):
        values = []
        for i in range(count):
            if i:
                reader.expect(",")
            values.append(reader.argument())
        return {"values": values}

    return read


READERS = {
    **dict.fromkeys(["add", "sub", "mul", "and", "or", "xor", "shl", "lshr"], read_binary),
    **dict.fromkeys(["zext", "sext", "trunc", "bitcast", "ptrtoint"], read_conversion),
    "icmp": read_comparison,
    "alloca": read_allocation,
    "load": read_load,
    "store": read_store,
    "getelementptr": read_address,
    "br": read_branch,
    "switch": read_switch,
    "phi": read_phi,
    "call": read_call,
    "ret": read_return,
    "extractelement": read_values(2),
    "insertelement": read_values(3),
    "shufflevector": read_values(3),
}


def read_instruction(text):
    reader = Reader(text)
    result = None
    if reader.peek().startswith("%"):
        result = reader.next()[1:]
        reader.expect("=")
    opcode = reader.next()
    if opcode not in READERS:
        # Only an error if the proof comes to it. What detects the CPU's features does more.
        return Instruction("unsupported", result, {}, reader.text)
    try:
        operands = READERS[opcode](reader)
        reader.finish()
    except ProofError:
        return Instruction("unsupported", result, {}, reader.text)
    return Instruction(opcode, result, operands, reader.text)


def read_function(lines):
    reader = Reader(lines[0].split("{")[0])
    while not reader.peek().startswith("@"):
        reader.position += 1
    function = Function(reader.next()[1:], [])
    reader.expect("(")
    while not reader.accept(")"):
        type_, value = reader.argument()
        function.parameters.append((type_, value.name))
        reader.accept(",")

    block = None
    body = iter(lines[1:])
    for line in body:
        label = re.match(r"([\w.$-]+):", line)
        if label:
            block = function.blocks.setdefault(label[1], [])
            if len(function.blocks) == 1:
                function.entry = label[1]
        elif line.strip():
            # A switch lists its cases on lines of their own.
            while line.count("[") > line.count("]"):
                line += next(body)
            block.append(read_instruction(line))
    return function


def read_module(text):
    layout = re.search(r'^target datalayout = "([^"]*)"', text, re.MULTILINE)[1]
    if not layout.startswith("e"):
        raise ProofError("only little-endian targets are understood")
    functions, constants = {}, {}
    lines = iter(text.splitlines())
    for line in lines:
        if line.startswith("define"):
            body = [line]
            while (line := next(lines)) != "}":
                body.append(line)
            function = read_function(body)
            functions[function.name] = function
        elif match := re.match(r"@([\w.]+) = internal constant (.*), align \d+$", line):
            reader = Reader(match[2])
            constants[match[1]] = reader.argument()
    return Module(32 if "p:32:32" in layout else 64, functions, constants)
