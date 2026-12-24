// A program that uses the C interface as a binding would, which Scripts/test-c-library.sh
// links with each kind of library that Scripts/build-c-library.sh builds.

#include "mhkv.h"

#include <stdio.h>

#define CHECK(condition)                                  \
  if (!(condition)) {                                     \
    fprintf(stderr, "Failed: %s\n", #condition);          \
    return 1;                                             \
  }

int main(void) {
  CHECK(mhkv_abi_version() == MHKV_ABI_VERSION);

  mhkv_configuration *configuration = mhkv_configuration_create_temporary();
  mhkv_store *store = NULL;
  CHECK(mhkv_store_open(configuration, &store) == MHKV_OK);
  mhkv_configuration_destroy(configuration);

  CHECK(mhkv_store_lock_exclusive(store));
  CHECK(mhkv_store_set_int32(store, "count", 7, mhkv_expiry_never()));
  CHECK(mhkv_store_unlock_exclusive(store));
  CHECK(mhkv_store_sync(store) == MHKV_OK);
  CHECK(!mhkv_store_unlock_exclusive(store));

  int32_t count = 0;
  CHECK(mhkv_store_get_int32(store, "count", &count));
  CHECK(count == 7);

  mhkv_store_destroy(store);
  return 0;
}
