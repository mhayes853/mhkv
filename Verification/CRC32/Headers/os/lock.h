// What the lock in `CMHKVCrypto.h` needs of <os/lock.h>. The checksum does not use it.
#pragma once
#include <stdbool.h>
#define OS_UNFAIR_LOCK_INIT 0
typedef int os_unfair_lock;
void os_unfair_lock_lock(os_unfair_lock *);
bool os_unfair_lock_trylock(os_unfair_lock *);
void os_unfair_lock_unlock(os_unfair_lock *);
