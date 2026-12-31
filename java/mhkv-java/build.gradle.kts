plugins { `java-library` }

dependencies {
  implementation(project(":mhkv-jni"))
  testImplementation(project(":mhkv"))
}

tasks.test {
  val interop = providers.environmentVariable("MHKV_INTEROP_DIRECTORY")
  outputs.upToDateWhen { !interop.isPresent }
}
