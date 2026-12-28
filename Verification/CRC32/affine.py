"""Bits as the XOR of unknown bits, and the operations that keep them so.

A bit is an integer used as a set: bit 0 of the integer is the constant 1, and every other bit of it
is one unknown. A bit is the XOR of the members of its set, and no two sets are the same function of
the unknowns. So two bits are equal for every value of the unknowns exactly when their integers are
equal, and comparing them proves or disproves it.

A value is a tuple of bits, lowest first. An operation whose result is no XOR of its inputs, such as
AND of two unknowns, raises `ProofError` rather than approximating.
"""


class ProofError(Exception):
    """The proof does not go through, whether the code is wrong or does what this cannot follow."""


class Unknowns:
    """Hands out bits nothing is known about."""

    def __init__(self):
        self._count = 0

    def fresh(self, width):
        first = self._count + 1
        self._count += width
        return tuple(1 << (first + i) for i in range(width))


def constant(value, width):
    return tuple((value >> i) & 1 for i in range(width))


def is_constant(bits):
    return all(bit <= 1 for bit in bits)


def to_int(bits):
    if not is_constant(bits):
        raise ProofError("a number that has to be known depends on the data")
    return sum(bit << i for i, bit in enumerate(bits))


def xor(a, b):
    return tuple(x ^ y for x, y in zip(a, b, strict=True))


def invert(a):
    return tuple(x ^ 1 for x in a)


def and_(a, b):
    def bit(x, y):
        if x <= 1:
            return y if x else 0
        if y <= 1:
            return x if y else 0
        raise ProofError("AND of two unknown bits")

    return tuple(bit(x, y) for x, y in zip(a, b, strict=True))


def shift_left(a, amount):
    check_shift(a, amount)
    return (constant(0, amount) + a)[: len(a)]


def shift_right(a, amount):
    check_shift(a, amount)
    return a[amount:] + constant(0, amount)


def check_shift(a, amount):
    if amount >= len(a):
        raise ProofError("a shift by the whole width or more is undefined")


def carryless_multiply(a, b):
    """The product of two polynomials over GF(2), one of which is known."""
    if not is_constant(b):
        a, b = b, a
    if not is_constant(b):
        raise ProofError("a product of two unknown polynomials")
    product = [0] * (len(a) + len(b))
    for shift, factor in enumerate(b):
        if factor:
            for i, bit in enumerate(a):
                product[shift + i] ^= bit
    return tuple(product)


def look_up(entry, index):
    """`entry(i)` for the unknown number `index`, given every entry it can be.

    A table is an XOR of its index's bits if each entry is the XOR of those of the bits set in it.
    That is checked for all of them.
    """
    unknown = [i for i, bit in enumerate(index) if bit > 1]
    if len(unknown) > 8:
        raise ProofError("a table is indexed with more than a byte")
    base = sum(1 << i for i, bit in enumerate(index) if bit == 1)
    first = entry(base)
    columns = [xor(entry(base | 1 << i), first) for i in unknown]

    for choice in range(1 << len(unknown)):
        chosen = [n for n in range(len(unknown)) if choice >> n & 1]
        expected = first
        for n in chosen:
            expected = xor(expected, columns[n])
        if entry(base | sum(1 << unknown[n] for n in chosen)) != expected:
            raise ProofError("a table is not linear in its index")

    result = first
    for i, column in zip(unknown, columns):
        result = tuple(r ^ (index[i] if c else 0) for r, c in zip(result, column))
    return result
