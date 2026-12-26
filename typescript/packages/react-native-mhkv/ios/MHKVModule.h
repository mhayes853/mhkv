#pragma once

#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>

#ifdef RCT_NEW_ARCH_ENABLED
#import <RNMHKVSpec/RNMHKVSpec.h>
@interface MHKVModule : NSObject <NativeMHKVSpec>
#else
@interface MHKVModule : NSObject <RCTBridgeModule>
#endif

@end
