import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.dsl.KotlinMultiplatformExtension

plugins {
  alias(libs.plugins.kotlin.multiplatform) apply false
  alias(libs.plugins.kotlin.serialization) apply false
}

allprojects {
  group = "io.github.mhayes853"
  version = "0.1.0-SNAPSHOT"
}

// The machine that builds, in the names that `NativeLibraries.kt` gives platforms.
val hostPlatform = run {
  val system = if (System.getProperty("os.name").startsWith("Mac")) "macos" else "linux"
  val processor = if (System.getProperty("os.arch") in listOf("aarch64", "arm64")) "arm64" else "x64"
  "$system-$processor"
}
extra["hostPlatform"] = hostPlatform

// What every module has in common.
subprojects {
  apply(plugin = "maven-publish")

  plugins.withId("org.jetbrains.kotlin.multiplatform") {
    configure<KotlinMultiplatformExtension> {
      explicitApi()
      compilerOptions { allWarningsAsErrors.set(true) }

      jvm {
        compilerOptions { jvmTarget.set(JvmTarget.JVM_11) }
      }
      // The store is only built for this machine. A Mac could compile for Linux too, and would put a
      // library for macOS in it.
      when (hostPlatform) {
        "linux-x64" -> linuxX64()
        "macos-arm64" -> macosArm64()
      }

      sourceSets.commonTest.dependencies { implementation(kotlin("test")) }
    }
  }

  // `-PtestJava=11` runs the tests on another version of Java than the one that builds.
  providers.gradleProperty("testJava").orNull?.let { version ->
    tasks.withType<Test>().configureEach {
      val toolchains = project.extensions.getByType<JavaToolchainService>()
      javaLauncher.set(
        toolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(version)) }
      )
    }
  }
}
