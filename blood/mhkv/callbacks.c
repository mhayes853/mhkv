// Queues what the library reports through callbacks, for Blood to read on its own threads, and
// remembers which stores a thread has locked. No Blood code ever runs on a thread of the library.
#define _GNU_SOURCE
#include "mhkv.h"
#include <fcntl.h>
#include <limits.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

typedef struct event {
  struct event *next;
  int32_t kind, detail;
  char *strings;  // Packed: each is followed by its terminator.
  size_t size, capacity;
  size_t *slots, slot_count, key_count;  // A hash table of the keys: 1 + the offset of each.
} event;
typedef struct mhkv_blood_queue {
  pthread_mutex_t lock;
  event *head, **end;
  int references, descriptors[2];
  bool ended, readable;
  mhkv_subscription *subscription;
} mhkv_blood_queue;

static pthread_mutex_t logs_lock = PTHREAD_MUTEX_INITIALIZER;
static mhkv_blood_queue *logs;

static mhkv_blood_queue *queue_create(void) {
  mhkv_blood_queue *q = calloc(1, sizeof *q);
  if (!q || pipe(q->descriptors)) abort();
  for (int i = 0; i < 2; i++) fcntl(q->descriptors[i], F_SETFD, FD_CLOEXEC);
  pthread_mutex_init(&q->lock, NULL);
  q->references = 2;  // The reader's, and the callback's until its context is released.
  q->end = &q->head;
  return q;
}

// With the lock held. The descriptor holds one byte exactly while there is something to read.
static void queue_signal(mhkv_blood_queue *q) {
  bool readable = q->head || q->ended;
  char byte = 0;
  if (readable && !q->readable) while (write(q->descriptors[1], &byte, 1) < 0) {}
  if (!readable && q->readable) while (read(q->descriptors[0], &byte, 1) < 0) {}
  q->readable = readable;
}

static void event_free(event *e) { free(e->strings); free(e->slots); free(e); }

static void event_add(event *e, const char *string) {
  size_t size = strlen(string) + 1;
  if (e->capacity - e->size < size) {
    e->capacity = e->capacity * 2 + size;
    if (!(e->strings = realloc(e->strings, e->capacity))) abort();
  }
  memcpy(e->strings + e->size, string, size);
  e->size += size;
}

// FNV-1a, which goes on from `hash`.
#define HASH_START 14695981039346656037u
static uint64_t hash_string(uint64_t hash, const char *string) {
  for (; *string; string++) hash = (hash ^ (unsigned char)*string) * 1099511628211u;
  return hash;
}

// The slot that holds `key`, or the empty one it belongs in.
static size_t *event_slot(event *e, const char *key) {
  size_t i = hash_string(HASH_START, key) & (e->slot_count - 1);
  while (e->slots[i] && strcmp(e->strings + e->slots[i] - 1, key)) i = (i + 1) & (e->slot_count - 1);
  return &e->slots[i];
}

// Adds `key` unless it is there, so that each is listed once, in the order they first changed.
static void event_add_key(event *e, const char *key) {
  if (e->key_count * 2 >= e->slot_count) {
    free(e->slots);
    e->slot_count = e->slot_count ? e->slot_count * 2 : 16;
    if (!(e->slots = calloc(e->slot_count, sizeof *e->slots))) abort();
    for (size_t at = 0; at < e->size; at += strlen(e->strings + at) + 1) *event_slot(e, e->strings + at) = at + 1;
  }
  size_t *slot = event_slot(e, key);
  if (*slot) return;
  *slot = e->size + 1;
  e->key_count++;
  event_add(e, key);
}

static void queue_unreference(mhkv_blood_queue *q) {
  pthread_mutex_lock(&q->lock);
  int left = --q->references;
  pthread_mutex_unlock(&q->lock);
  if (left) return;
  for (event *e = q->head; e;) { event *next = e->next; event_free(e); e = next; }
  close(q->descriptors[0]); close(q->descriptors[1]);
  pthread_mutex_destroy(&q->lock);
  free(q);
}

// With the lock held.
static event *queue_append(mhkv_blood_queue *q, int32_t kind, int32_t detail) {
  event *e = calloc(1, sizeof *e);
  if (!e) abort();
  e->kind = kind; e->detail = detail;
  *q->end = e;
  q->end = &e->next;
  return e;
}
static event **queue_find(mhkv_blood_queue *q, int32_t kind) {
  event **at = &q->head;
  while (*at && (*at)->kind != kind) at = &(*at)->next;
  return at;
}

static void queue_push(mhkv_blood_queue *q, int32_t kind, int32_t detail, const char *const *strings, size_t count) {
  pthread_mutex_lock(&q->lock);
  event *e = queue_append(q, kind, detail);
  for (size_t i = 0; i < count; i++) event_add(e, strings[i]);
  queue_signal(q);
  pthread_mutex_unlock(&q->lock);
}

// Merges the change with those waiting, by the rules of the Swift package's `ChangeQueue`: one
// event of local keys, one of external keys, and one for each reason the whole store changed,
// which takes the place of external keys. Local keys are never dropped.
static void queue_merge(mhkv_blood_queue *q, const mhkv_change_batch *batch) {
  int32_t kind = (int32_t)batch->kind;
  pthread_mutex_lock(&q->lock);
  if (q->ended) { pthread_mutex_unlock(&q->lock); return; }
  if (kind == MHKV_CHANGE_LOCAL_KEYS || kind == MHKV_CHANGE_EXTERNAL_KEYS) {
    bool covered = kind == MHKV_CHANGE_EXTERNAL_KEYS && *queue_find(q, MHKV_CHANGE_WHOLE_STORE);
    if (batch->key_count && !covered) {
      event *e = *queue_find(q, kind);
      if (!e) e = queue_append(q, kind, batch->whole_store_reason);
      for (size_t i = 0; i < batch->key_count; i++) event_add_key(e, batch->keys[i]);
    }
  } else {
    event *e = q->head;
    while (e && (e->kind != MHKV_CHANGE_WHOLE_STORE || e->detail != batch->whole_store_reason)) e = e->next;
    if (!e) {
      event **at = queue_find(q, MHKV_CHANGE_EXTERNAL_KEYS), *external = *at;
      if (external) {
        *at = external->next;
        if (!*at) q->end = at;
        event_free(external);
      }
      queue_append(q, MHKV_CHANGE_WHOLE_STORE, batch->whole_store_reason);
    }
  }
  queue_signal(q);
  pthread_mutex_unlock(&q->lock);
}

static void queue_end(mhkv_blood_queue *q) {
  pthread_mutex_lock(&q->lock);
  q->ended = true;
  queue_signal(q);
  pthread_mutex_unlock(&q->lock);
}
static void on_release(void *context) { queue_end(context); queue_unreference(context); }
static void on_change(void *context, const mhkv_change_batch *batch) { queue_merge(context, batch); }
static void on_log(void *context, mhkv_log_level level, const char *text, const char *file, const char *function, int32_t line) {
  queue_push(context, level, line, (const char *const[]){text, file, function}, 3);
}
static void on_failure(void *context, const char *id, mhkv_integrity_failure_kind kind) {
  queue_push(context, kind, 0, &id, 1);
}

mhkv_blood_queue *mhkv_blood_queue_changes(mhkv_store *store, const char *key, const char *separator) {
  mhkv_blood_queue *q = queue_create();
  q->subscription = separator ? mhkv_store_subscribe_under(store, key, separator, q, on_change, on_release)
    : key ? mhkv_store_subscribe_key(store, key, q, on_change, on_release)
    : mhkv_store_subscribe(store, q, on_change, on_release);
  // A store that closed before this has told its listeners so, and will not tell this one.
  if (mhkv_store_is_closed(store)) queue_end(q);
  return q;
}
mhkv_blood_queue *mhkv_blood_queue_logs(void) {
  mhkv_blood_queue *q = queue_create();
  pthread_mutex_lock(&logs_lock);
  logs = q;
  mhkv_log_set_handler(q, on_log, on_release);
  pthread_mutex_unlock(&logs_lock);
  return q;
}
mhkv_blood_queue *mhkv_blood_queue_integrity_failures(void) {
  mhkv_blood_queue *q = queue_create();
  q->subscription = mhkv_subscribe_to_integrity_failures(q, on_failure, on_release);
  return q;
}
int32_t mhkv_blood_queue_descriptor(mhkv_blood_queue *q) { return q->descriptors[0]; }
bool mhkv_blood_queue_ended(mhkv_blood_queue *q) {
  pthread_mutex_lock(&q->lock);
  bool ended = q->ended && !q->head;
  pthread_mutex_unlock(&q->lock);
  return ended;
}
// Follows "Buffers" of mhkv.h: the event is taken only when all of its strings fit.
bool mhkv_blood_queue_next(mhkv_blood_queue *q, int32_t *kind, int32_t *detail, char *buffer, size_t capacity, size_t *out_size) {
  pthread_mutex_lock(&q->lock);
  event *e = q->head;
  if (e) {
    *kind = e->kind; *detail = e->detail; *out_size = e->size;
    if (e->size <= capacity) {
      if (e->size) memcpy(buffer, e->strings, e->size);
      q->head = e->next;
      if (!q->head) q->end = &q->head;
      queue_signal(q);
    }
  }
  bool found = e != NULL, taken = found && *out_size <= capacity;
  pthread_mutex_unlock(&q->lock);
  if (taken) event_free(e);
  return found;
}
void mhkv_blood_queue_destroy(mhkv_blood_queue *q) {
  pthread_mutex_lock(&logs_lock);
  if (logs == q) { logs = NULL; mhkv_log_set_handler(NULL, NULL, NULL); }
  pthread_mutex_unlock(&logs_lock);
  mhkv_subscription_cancel(q->subscription);  // Does nothing for the log, which has none.
  queue_unreference(q);
}

// Names the files a store is over, which are what a lock belongs to.
uint64_t mhkv_blood_identity(const char *directory, const char *id) {
  char path[PATH_MAX];
  uint64_t hash = hash_string(HASH_START, realpath(directory, path) ? path : directory);
  return hash_string(hash_string(hash, "/"), id);
}
static _Thread_local struct held { uint64_t identity; uint32_t depth; } held[64];
// The entry of `identity`, or else an empty one, or else NULL.
static struct held *held_find(uint64_t identity) {
  struct held *empty = NULL;
  for (int i = 0; i < 64; i++) {
    if (held[i].depth && held[i].identity == identity) return &held[i];
    if (!held[i].depth && !empty) empty = &held[i];
  }
  return empty;
}
void mhkv_blood_lock_entered(uint64_t identity) {
  struct held *entry = held_find(identity);
  if (!entry) abort();
  entry->identity = identity;
  entry->depth++;
}
bool mhkv_blood_lock_is_held(uint64_t identity) {
  struct held *entry = held_find(identity);
  return entry && entry->depth;
}
void mhkv_blood_lock_left(uint64_t identity) {
  struct held *entry = held_find(identity);
  if (entry && entry->depth) entry->depth--;
}
