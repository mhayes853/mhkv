#import "MHKVModule.h"

#import <ReactCommon/RCTTurboModule.h>
#import <ReactCommon/RCTTurboModuleWithJSIBindings.h>

#include "MHKVHostObject.h"

@interface MHKVModule () <RCTTurboModuleWithJSIBindings>
@end

@implementation MHKVModule {
  BOOL _installed;
}

RCT_EXPORT_MODULE(MHKV)

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

// React Native calls this when it creates the module, before JavaScript can call `install`.
- (void)installJSIBindingsWithRuntime:(facebook::jsi::Runtime &)runtime
                          callInvoker:(const std::shared_ptr<facebook::react::CallInvoker> &)callInvoker {
  if (!_installed) {
    mhkv::rn::installMHKVBindings(runtime, callInvoker);
    _installed = YES;
  }
}

- (NSNumber *)install {
  return @(_installed);
}

- (NSString *)defaultDirectory {
  NSArray<NSString *> *paths =
    NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
  NSString *documents = paths.firstObject ?: NSTemporaryDirectory();
  return [documents stringByAppendingPathComponent:@"mmkv"];
}

- (NSString *_Nullable)appGroupDirectory:(NSString *)identifier {
  if (identifier.length == 0) {
    return nil;
  }
  NSURL *container =
    [[NSFileManager defaultManager] containerURLForSecurityApplicationGroupIdentifier:identifier];
  if (container == nil) {
    return nil;
  }
  return [[container URLByAppendingPathComponent:@"mmkv" isDirectory:YES] path];
}

#ifdef RCT_NEW_ARCH_ENABLED
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeMHKVSpecJSI>(params);
}
#endif

@end
