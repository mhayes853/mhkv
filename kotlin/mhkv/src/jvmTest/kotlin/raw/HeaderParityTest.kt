package io.github.mhayes853.mhkv.raw

import io.github.mhayes853.mhkv.MMKVException
import io.github.mhayes853.mhkv.jni.MHKVConstants
import io.github.mhayes853.mhkv.jni.MHKVNativeLibrary
import java.io.File
import java.lang.reflect.Modifier
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The raw layer mirrors `mhkv.h`. The tests of `mhkv-jni` hold its classes to the header, and these
 * hold the raw layer to those classes.
 */
class HeaderParityTest {
  @Test
  fun `every function of the header is wrapped`() {
    val declared = MHKVNativeLibrary::class.java.declaredMethods
      .filter { Modifier.isNative(it.modifiers) }
      .map { it.name }
    val wrapped = RawLibrary::class.java.methods.map { it.name }

    assertEquals(declared.sorted(), wrapped.sorted())
  }

  @Test
  fun `every constant of the header has its value`() {
    val constants = Class.forName("io.github.mhayes853.mhkv.raw.ConstantsKt")

    assertEquals(constantsOf(MHKVConstants::class.java), constantsOf(constants))
  }

  @Test
  fun `every status of the header has a name`() {
    // The statuses are the first constants after the version, and the message function follows them.
    val header = File(System.getProperty("mhkv.header")).readText()
    val declared = Regex("""^#define MHKV_\w+ (\d+)$""", RegexOption.MULTILINE)
      .findAll(header.substringAfter("#define MHKV_OK 0").substringBefore("mhkv_status_message"))
      .map { it.groupValues[1].toInt() }
      .toList()

    assertTrue(declared.size > 20, "The header was not read.")
    assertEquals(declared, MMKVException.Status.entries.map { it.code })
  }

  private fun constantsOf(type: Class<*>): Map<String, Long> = type.declaredFields
    .filter { Modifier.isStatic(it.modifiers) }
    .associate { it.name to (it.get(null) as Number).toLong() }
}
