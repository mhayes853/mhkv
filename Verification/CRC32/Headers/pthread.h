// What the lock in `CMHKVCrypto.h` needs of <pthread.h>. The checksum does not use it.
#pragma once
#define PTHREAD_MUTEX_NORMAL 0
typedef int pthread_mutex_t;
typedef int pthread_mutexattr_t;
typedef unsigned long pthread_t;
int pthread_mutexattr_init(pthread_mutexattr_t *);
int pthread_mutexattr_settype(pthread_mutexattr_t *, int);
int pthread_mutexattr_destroy(pthread_mutexattr_t *);
int pthread_mutex_init(pthread_mutex_t *, const pthread_mutexattr_t *);
int pthread_mutex_destroy(pthread_mutex_t *);
int pthread_mutex_lock(pthread_mutex_t *);
int pthread_mutex_trylock(pthread_mutex_t *);
int pthread_mutex_unlock(pthread_mutex_t *);
pthread_t pthread_self(void);
