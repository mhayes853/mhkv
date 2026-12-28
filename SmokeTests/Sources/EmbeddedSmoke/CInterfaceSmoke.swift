import CMHKV
import MHKVC

func smokeTestCInterface() {
  expect(mhkv_abi_version() == UInt32(MHKV_ABI_VERSION))

  let configuration = mhkv_configuration_create_temporary()
  var opened: OpaquePointer?
  expect(mhkv_store_open(configuration, &opened) == MHKV_OK)
  mhkv_configuration_destroy(configuration)
  guard let store = opened else { return expect(false) }

  let calls = Counter()
  let context = Unmanaged.passUnretained(calls).toOpaque()
  let subscription = mhkv_store_subscribe(
    store,
    context,
    { context, _ in
      if let context { Unmanaged<Counter>.fromOpaque(context).takeUnretainedValue().value += 1 }
    },
    nil
  )
  expect(mhkv_store_set_int32(store, "count", 7, mhkv_expiry_never()))
  expect(calls.value == 1)
  mhkv_subscription_cancel(subscription)

  var count: Int32 = 0
  expect(mhkv_store_get_int32(store, "count", &count))
  expect(count == 7)
  expect(!mhkv_store_get_int32(store, "missing", &count))
  expect(mhkv_store_sync(store) == MHKV_OK)
  mhkv_store_destroy(store)
}
