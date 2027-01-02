plugins { `java-library` }

dependencies {
  implementation(project(":mhkv-jni"))
  testImplementation(project(":mhkv"))
}
