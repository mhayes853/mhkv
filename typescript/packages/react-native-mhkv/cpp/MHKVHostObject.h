#pragma once

#include <ReactCommon/CallInvoker.h>
#include <jsi/jsi.h>
#include <memory>

namespace mhkv::rn {

/**
 * Installs `global.__MHKVRaw` on the given JSI runtime, exposing every function
 * declared in `swiftmmkv.h`. Verifies `swiftmmkv_abi_version() == SWIFTMMKV_ABI_VERSION`
 * and throws a `jsi::JSError` on mismatch.
 */
void installMHKVBindings(
  facebook::jsi::Runtime &runtime,
  std::shared_ptr<facebook::react::CallInvoker> callInvoker);

} // namespace mhkv::rn
