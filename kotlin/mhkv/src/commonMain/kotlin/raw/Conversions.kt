package io.github.mhayes853.mhkv.raw

/** The string as the header takes one: its UTF-8 and a terminator. */
internal fun String.toCString(): ByteArray {
  requireNoTerminator(this)
  val utf8 = this.encodeToByteArray()
  return utf8.copyOf(utf8.size + 1)
}

/** The strings as the header takes a list: end to end, each followed by a terminator. */
internal fun Iterable<String>.toPackedList(): ByteArray {
  val packed = StringBuilder()
  for (string in this) {
    requireNoTerminator(string)
    packed.append(string).append(TERMINATOR)
  }
  return packed.toString().encodeToByteArray()
}

/** The strings of a packed list, in the order they are in it. */
internal fun ByteArray.unpackStrings(): List<String> {
  val strings = mutableListOf<String>()
  var start = 0
  for (index in this.indices) {
    if (this[index] == 0.toByte()) {
      strings += this.decodeToString(start, index)
      start = index + 1
    }
  }
  return strings
}

/**
 * Reads a value of no fixed size, as "Buffers" in the header describes.
 *
 * @param read Copies the value into the buffer if all of it fits, sets the element of the array to
 *   the value's size, and returns whether there is a value.
 */
internal inline fun readBytes(
  read: (buffer: ByteArray, outSize: LongArray) -> Boolean
): ByteArray? {
  val outSize = LongArray(1)
  var buffer = ByteArray(INITIAL_CAPACITY)
  // The value can grow between two reads, so the size is checked after every one of them.
  while (read(buffer, outSize)) {
    val size = outSize[0]
    if (size == buffer.size.toLong()) return buffer
    if (size < buffer.size) return buffer.copyOf(size.toInt())
    check(size <= Int.MAX_VALUE) { "A value of $size bytes does not fit in an array." }
    buffer = ByteArray(size.toInt())
  }
  return null
}

/** Enough for most keys and values, so that they are read once. */
private const val INITIAL_CAPACITY = 256

private const val TERMINATOR = '\u0000'

private fun requireNoTerminator(string: String) {
  require(TERMINATOR !in string) { "A key, or a string of a list, cannot contain U+0000." }
}
