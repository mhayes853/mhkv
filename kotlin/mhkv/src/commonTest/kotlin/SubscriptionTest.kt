package io.github.mhayes853.mhkv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class SubscriptionTest {
  @Test
  fun closeDuringRegistrationReleasesTheHandleWhenItArrives() {
    val cancelled = mutableListOf<Long>()
    val subscription = nativeSubscription({ cancelled += it }) {
      it.close()
      it.close()
      assertTrue(cancelled.isEmpty())
      42L
    }
    assertEquals(listOf(42L), cancelled)
    subscription.close()
    assertEquals(listOf(42L), cancelled)
  }

  @Test
  fun theListenerAndCallerShareOneCancellation() {
    val cancelled = mutableListOf<Long>()
    lateinit var listener: AutoCloseable
    val subscription = nativeSubscription({ cancelled += it }) {
      listener = it
      42L
    }
    assertTrue(cancelled.isEmpty())
    listener.close()
    subscription.close()
    assertEquals(listOf(42L), cancelled)
  }
}
