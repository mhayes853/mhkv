package io.github.mhayes853.mhkv

import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

internal actual fun runOnThreads(count: Int, body: (index: Int) -> Unit) {
  val executor = Executors.newFixedThreadPool(count)
  try {
    val results = (0 until count).map { index -> executor.submit(Callable { body(index) }) }
    results.forEach { it.get(60, TimeUnit.SECONDS) }
  } finally {
    executor.shutdownNow()
  }
}

internal actual fun collectingUncaught(body: () -> Unit): List<Throwable> {
  val errors = mutableListOf<Throwable>()
  val thread = Thread.currentThread()
  thread.setUncaughtExceptionHandler { _, error -> errors += error }
  try {
    body()
  } finally {
    thread.uncaughtExceptionHandler = null
  }
  return errors
}

internal actual fun environmentVariable(name: String): String? = System.getenv(name)

internal actual fun collectGarbage(): Unit = System.gc()

internal actual val platformName: String = "jvm"
