plugins { `java-library` }

dependencies {
  api(project(":mhkv-java"))
  api(libs.protobuf)
}
