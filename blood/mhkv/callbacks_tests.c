// The merging of `callbacks.c`, given changes that are hard to cause from one process.
//
// `callbacks_tests write DIRECTORY ID KEY` is another process instead, for the tests in Blood: it
// opens a store and writes KEY to it.
#include "callbacks.c"
#include <stdio.h>
#include <assert.h>

static void change(mhkv_blood_queue *q, uint32_t kind, int32_t reason, const char *keys) {
  char copy[64]; const char *list[8]; size_t count = 0;
  strcpy(copy, keys);
  for (char *key = strtok(copy, " "); key; key = strtok(NULL, " ")) list[count++] = key;
  on_change(q, &(mhkv_change_batch){.kind = kind, .whole_store_reason = reason, .keys = count ? list : NULL, .key_count = count});
}
static bool readable(mhkv_blood_queue *q) {
  int flags = fcntl(q->descriptors[0], F_GETFL); char byte;
  fcntl(q->descriptors[0], F_SETFL, flags | O_NONBLOCK);
  bool found = read(q->descriptors[0], &byte, 1) == 1;
  if (found) assert(write(q->descriptors[1], &byte, 1) == 1);
  fcntl(q->descriptors[0], F_SETFL, flags);
  return found;
}
static void expect(mhkv_blood_queue *q, int32_t kind, int32_t reason, const char *keys) {
  int32_t k, d; char buffer[64]; size_t size;
  assert(readable(q) && mhkv_blood_queue_next(q, &k, &d, buffer, sizeof buffer, &size));
  for (size_t i = 0; i + 1 < size; i++) if (!buffer[i]) buffer[i] = ' ';
  if (!size) buffer[0] = 0;
  assert(k == kind && d == reason && !strcmp(buffer, keys));
}
static void expect_none(mhkv_blood_queue *q) {
  int32_t k, d; char buffer[1]; size_t size;
  assert(!readable(q) && !mhkv_blood_queue_next(q, &k, &d, buffer, 1, &size));
}
enum { L = MHKV_CHANGE_LOCAL_KEYS, X = MHKV_CHANGE_EXTERNAL_KEYS, W = MHKV_CHANGE_WHOLE_STORE, N = -1, RESUMED = 1, CLOSED = 3 };

enum { WRITERS = 4, KEYS = 50000 };
static mhkv_blood_queue *shared;
static void *writer(void *argument) {
  for (int i = 0; i < KEYS; i++) {
    char key[32]; const char *keys[] = {key};
    snprintf(key, sizeof key, "%d.%d", (int)(intptr_t)argument, i);
    for (int twice = 0; twice < 2; twice++) on_change(shared, &(mhkv_change_batch){.kind = L, .whole_store_reason = N, .keys = keys, .key_count = 1});
  }
  return NULL;
}

static int write_key(char **arguments) {
  mhkv_configuration *configuration = mhkv_configuration_create(arguments[0], MHKV_MODE_MULTI_PROCESS);
  mhkv_configuration_set_id(configuration, arguments[1]);
  mhkv_store *store = NULL;
  bool written = mhkv_store_open(configuration, &store) == MHKV_OK
    && mhkv_store_set_string(store, arguments[2], "elsewhere", MHKV_EXPIRY_DEFAULT);
  if (store) { mhkv_store_close(store); mhkv_store_destroy(store); }
  mhkv_configuration_destroy(configuration);
  return !written;
}

int main(int count, char **arguments) {
  if (count == 5 && !strcmp(arguments[1], "write")) return write_key(arguments + 2);
  mhkv_blood_queue *q = queue_create(CHANGES);
  // Each kind that names keys is one event, with each key once.
  change(q, X, N, "x y"); change(q, L, N, "a"); change(q, X, N, "z x"); change(q, L, N, "b a");
  expect(q, X, N, "x y z"); expect(q, L, N, "a b"); expect_none(q);
  // The whole store takes the place of external keys, before it and after it.
  change(q, X, N, "x"); change(q, L, N, "a"); change(q, W, RESUMED, ""); change(q, X, N, "y");
  expect(q, L, N, "a"); expect(q, W, RESUMED, ""); expect_none(q);
  // It waits once for each reason, and local keys are always delivered.
  change(q, W, RESUMED, ""); change(q, L, N, "a"); change(q, W, CLOSED, ""); change(q, W, RESUMED, ""); change(q, L, N, "b");
  expect(q, W, RESUMED, ""); expect(q, L, N, "a b"); expect(q, W, CLOSED, ""); expect_none(q);
  // External keys that were last, or alone, leave a queue that still takes more.
  change(q, L, N, "a"); change(q, X, N, "x"); change(q, W, CLOSED, ""); expect(q, L, N, "a"); expect(q, W, CLOSED, "");
  change(q, X, N, "x"); change(q, W, CLOSED, ""); change(q, L, N, "a"); expect(q, W, CLOSED, ""); expect(q, L, N, "a");
  change(q, L, N, ""); expect_none(q);
  // A log's strings are kept as they are.
  const char *same[] = {"m", "m", "m"};
  queue_push(q, 1, 0, same, 3); queue_push(q, 1, 0, same, 3);
  expect(q, 1, 0, "m m m"); expect(q, 1, 0, "m m m"); expect_none(q);
  // Freed with events still waiting.
  change(q, X, N, "x"); change(q, L, N, "a");
  on_release(q); queue_unreference(q);

  // Read while four threads write, no key is lost. A key may repeat only once it was read.
  shared = queue_create(CHANGES);
  pthread_t threads[WRITERS];
  for (int i = 0; i < WRITERS; i++) pthread_create(&threads[i], NULL, writer, (void *)(intptr_t)i);
  static bool seen[WRITERS][KEYS];
  size_t capacity = 16, left = WRITERS * KEYS;
  char *buffer = malloc(capacity);
  while (left) {
    int32_t k, d; size_t size;
    if (!mhkv_blood_queue_next(shared, &k, &d, buffer, capacity, &size)) continue;
    if (size > capacity) { buffer = realloc(buffer, capacity = size); continue; }
    for (char *at = buffer; at < buffer + size; at += strlen(at) + 1) {
      int w, i; assert(sscanf(at, "%d.%d", &w, &i) == 2);
      if (!seen[w][i]) { seen[w][i] = true; left--; }
    }
  }
  for (int i = 0; i < WRITERS; i++) pthread_join(threads[i], NULL);
  free(buffer);
  on_release(shared); queue_unreference(shared);
  puts("callbacks.c: ok");
}
