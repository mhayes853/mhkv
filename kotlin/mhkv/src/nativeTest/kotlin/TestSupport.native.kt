@file:OptIn(
  ExperimentalForeignApi::class, ExperimentalNativeApi::class, NativeRuntimeApi::class,
  ObsoleteWorkersApi::class
)

package io.github.mhayes853.mhkv

import environment.getenv
import kotlin.experimental.ExperimentalNativeApi
import kotlin.native.concurrent.ObsoleteWorkersApi
import kotlin.native.concurrent.TransferMode
import kotlin.native.concurrent.Worker
import kotlin.native.runtime.GC
import kotlin.native.runtime.NativeRuntimeApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.toKString

internal actual fun runOnThreads(count: Int, body: (index: Int) -> Unit) {
  val workers = List(count) { Worker.start() }
  val results = workers.mapIndexed { index, worker ->
    worker.execute(TransferMode.SAFE, { { runCatching { body(index) } } }) { it() }
  }
  val outcomes = results.map { it.result }
  workers.forEach { it.requestTermination().result }
  outcomes.forEach { it.getOrThrow() }
}

internal actual fun collectingUncaught(body: () -> Unit): List<Throwable> {
  val errors = mutableListOf<Throwable>()
  val previous = setUnhandledExceptionHook { errors += it }
  try {
    body()
  } finally {
    setUnhandledExceptionHook(previous)
  }
  return errors
}

internal actual fun environmentVariable(name: String): String? = getenv(name)?.toKString()

internal actual fun collectGarbage(): Unit = GC.collect()

internal actual val platformName: String = "native"
