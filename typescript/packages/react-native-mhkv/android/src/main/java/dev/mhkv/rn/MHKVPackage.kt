package dev.mhkv.rn

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class MHKVPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
    return if (name == MHKVModule.NAME) MHKVModule(reactContext) else null
  }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider {
    return ReactModuleInfoProvider {
      mapOf(
        MHKVModule.NAME to ReactModuleInfo(
          MHKVModule.NAME,
          MHKVModule::class.java.name,
          false,
          false,
          false,
          true,
        )
      )
    }
  }
}
