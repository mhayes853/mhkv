plugins {
  alias(libs.plugins.kotlin.multiplatform)
  alias(libs.plugins.kotlin.serialization)
}

kotlin {
  sourceSets {
    commonMain.dependencies {
      api(project(":mhkv"))
      api(libs.serialization.core)
    }
    commonTest.dependencies {
      implementation(libs.serialization.cbor)
      implementation(libs.serialization.json)
    }
  }
}
