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

// What every module has in common.
subprojects {
  plugins.withId("org.jetbrains.kotlin.multiplatform") {
    configure<KotlinMultiplatformExtension> {
      explicitApi()
      compilerOptions { allWarningsAsErrors.set(true) }

      jvm {
        compilerOptions { jvmTarget.set(JvmTarget.JVM_11) }
      }
      linuxX64()
      macosArm64()

      sourceSets.commonTest.dependencies { implementation(kotlin("test")) }
    }
  }
}
