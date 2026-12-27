plugins {
  alias(libs.plugins.kotlin.multiplatform)
}

kotlin {
  sourceSets {
    commonMain.dependencies {
      api(project(":mhkv"))
      api(libs.coroutines.core)
    }
    commonTest.dependencies { implementation(libs.coroutines.test) }
  }
}
