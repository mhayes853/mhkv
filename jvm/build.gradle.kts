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

// Every binding ships the libraries that this script builds.
fun registerStore(name: String, library: String, vararg options: String) = tasks.register<Exec>(name) {
  val script = repository.resolve("Scripts/build-c-library.sh")
  inputs.files(script, repository.resolve("Package.swift"), repository.resolve("swift/Sources"))
  outputs.file(storeDirectory.resolve(library))
  commandLine(listOf(script.path, "--output", storeDirectory.path) + options)
}

val buildSharedStore = registerStore("buildSharedStore", System.mapLibraryName("mhkv"))
registerStore("buildStaticStore", "libmhkv.a", "--static").configure {
  // Both build in the same directory of SwiftPM's.
  mustRunAfter(buildSharedStore)
}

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
      when (Host.platform) {
        "linux-x64" -> linuxX64()
        "macos-arm64" -> macosArm64()
      }

      sourceSets.commonTest.dependencies { implementation(kotlin("test")) }
    }
  }

  val javaBinding = name.startsWith("mhkv-java")
  plugins.withId("java-library") {
    configure<JavaPluginExtension> { withSourcesJar() }
    configure<TestingExtension> {
      suites.named<JvmTestSuite>("test") { useJUnitJupiter(rootProject.libs.versions.junit) }
    }
    configure<PublishingExtension> {
      publications.create<MavenPublication>("maven") { from(components["java"]) }
    }
  }

  tasks.withType<JavaCompile>().configureEach {
    options.release.set(if (javaBinding) 17 else 11)
    options.encoding = "UTF-8"
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Werror"))
  }

  tasks.withType<Test>().configureEach {
    systemProperty("mhkv.header", storeHeader.path)
    inputs.file(storeHeader)
  }

  // The files that the interop tests share with Swift's are not inputs that Gradle knows of. The
  // tests of Kotlin/Native are not a `Test`.
  tasks.withType<AbstractTestTask>().configureEach {
    val interopDirectory = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
    outputs.upToDateWhen { !interopDirectory.isPresent }
  }

  // `-PtestJava=11` runs the tests on another version of Java than the one that builds.
  if (!javaBinding) providers.gradleProperty("testJava").orNull?.let { version ->
    tasks.withType<Test>().configureEach {
      val toolchains = project.the<JavaToolchainService>()
      javaLauncher = toolchains.launcherFor { languageVersion = JavaLanguageVersion.of(version) }
    }
  }
}

// Keep JNI in both language suites. Unqualified check and publishToMavenLocal still cover all modules.
for (binding in listOf("Java", "Kotlin")) {
  val modules = subprojects.filter {
    it.name == "mhkv-jni" || it.projectDir.parentFile.name == binding.lowercase()
  }
  tasks.register("check${binding}Bindings") {
    dependsOn(modules.map { "${it.path}:check" })
  }
  tasks.register("publish${binding}BindingsToMavenLocal") {
    dependsOn(modules.map { "${it.path}:publishToMavenLocal" })
  }
}
