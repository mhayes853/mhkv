package io.github.mhayes853.mhkv.raw

import java.io.File
import java.lang.reflect.Modifier
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The raw layer mirrors `mhkv.h`. These fail when the header gains something it lacks. */
class HeaderParityTest {
  private val header = File(System.getProperty("mhkv.header")).readLines()
    .filterNot { it.trimStart().startsWith("//") }
    .joinToString("\n")

  @Test
  fun `every function of the header is wrapped`() {
    val declared = Regex("""^[A-Za-z].*?\b(mhkv_\w+)\(""", RegexOption.MULTILINE).findAll(header)
      .filterNot { it.value.startsWith("typedef") }
      .map { it.groupValues[1] }
      .toSortedSet()
    val wrapped = RawLibrary::class.java.methods.map { it.name }.toSortedSet()

    assertTrue(declared.size > 80, "The header was not read.")
    assertEquals(declared.joinToString("\n"), wrapped.joinToString("\n"))
  }

  @Test
  fun `every constant of the header has its value`() {
    val declared = Regex("""^#define (MHKV_\w+) (\S+)$""", RegexOption.MULTILINE).findAll(header)
      .associate { it.groupValues[1] to it.groupValues[2].trim('(', ')').removeSuffix("ULL").toLong() }
      .toSortedMap()
    val constants = Class.forName("io.github.mhayes853.mhkv.raw.ConstantsKt").declaredFields
      .filter { Modifier.isStatic(it.modifiers) }
      .associate { it.name to (it.get(null) as Number).toLong() }
      .toSortedMap()

    assertTrue(declared.size > 30, "The header was not read.")
    assertEquals<Map<String, Long>>(declared, constants)
  }
}
