package mhkv

import (
	"context"
	"fmt"
	"iter"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/mhayes853/mhkv/go/internal/raw"
)

// CancelFunc stops a subscription. Calling it more than once is harmless.
//
// Letting go of a CancelFunc without calling it does NOT cancel the
// subscription; listeners stay active until cancelled or the store is closed.
type CancelFunc func()

// ChangeKind identifies what a ChangeBatch changed.
type ChangeKind int32

const (
	// ChangeLocalKeys means one operation set or removed the batch's Keys through this
	// package, in this process. An operation is one call, or everything the function given to
	// Store.Exclusive does.
	ChangeLocalKeys ChangeKind = ChangeKind(raw.ChangeLocalKeys)
	// ChangeExternalKeys means another process, or another copy of MMKV in this process,
	// set or removed the batch's Keys.
	ChangeExternalKeys ChangeKind = ChangeKind(raw.ChangeExternalKeys)
	// ChangeWholeStore means any key may read differently, and the store cannot say which.
	// The batch's Reason says why.
	ChangeWholeStore ChangeKind = ChangeKind(raw.ChangeWholeStore)
)

// String returns the name of the kind.
func (k ChangeKind) String() string {
	switch k {
	case ChangeLocalKeys:
		return "local-keys"
	case ChangeExternalKeys:
		return "external-keys"
	case ChangeWholeStore:
		return "whole-store"
	default:
		return fmt.Sprintf("ChangeKind(%d)", int32(k))
	}
}

// WholeStoreReason is why any key of a store may read differently.
type WholeStoreReason int32

const (
	// ReasonNone is the reason of every batch that is not a ChangeWholeStore.
	ReasonNone WholeStoreReason = iota
	// ReasonExternalChange means another process, or another copy of MMKV in this process,
	// changed keys the store could not identify.
	ReasonExternalChange
	// ReasonResumed means the store was resumed. It found nothing while it was suspended,
	// and another process may have changed it in the meantime.
	ReasonResumed
	// ReasonRestoredFromBackup means the store was overwritten with its copy in a backup.
	ReasonRestoredFromBackup
	// ReasonClosed means the store was closed, so every value now reads as missing. It is
	// the reason of the last batch a listener is given.
	ReasonClosed
)

// String returns the name of the reason, as the Swift interface spells it.
func (r WholeStoreReason) String() string {
	switch r {
	case ReasonNone:
		return "none"
	case ReasonExternalChange:
		return "external-change"
	case ReasonResumed:
		return "resumed"
	case ReasonRestoredFromBackup:
		return "restored-from-backup"
	case ReasonClosed:
		return "closed"
	default:
		return fmt.Sprintf("WholeStoreReason(%d)", int32(r))
	}
}

func (r WholeStoreReason) isExternal() bool {
	return r == ReasonExternalChange || r == ReasonResumed
}

// ChangeBatch describes one change to a store: the keys one operation set or removed here, the
// keys another process set or removed, or a change that may have touched any key.
//
// A batch is only ever one kind of change. An operation that notices another process's changes
// before making its own is reported as two batches: the external one first, and then its own.
//
// A ChangeBatch and its Keys are copied before the underlying C callback
// returns, so it may be retained freely. Its typed read methods read the
// current values from the store.
type ChangeBatch struct {
	// Kind says what changed.
	Kind ChangeKind
	// Reason says why any key may have changed. It is ReasonNone unless Kind is
	// ChangeWholeStore.
	Reason WholeStoreReason
	// Keys lists each key that was set or removed, each once, in the order they first
	// changed. It is empty when Kind is ChangeWholeStore.
	Keys []string
	// IsExternal reports whether the change came from another process or another copy
	// of MMKV in this process. Resuming a store counts, since another process may have
	// changed it in the meantime.
	IsExternal bool

	store *Store
}

func makeChangeBatch(rb raw.ChangeBatch, s *Store) ChangeBatch {
	switch rb.Kind {
	case raw.ChangeLocalKeys, raw.ChangeExternalKeys:
		return ChangeBatch{Kind: ChangeKind(rb.Kind), Keys: rb.Keys, IsExternal: rb.IsExternal, store: s}
	}
	reason := ReasonExternalChange // A reason this version does not know counts as one.
	switch rb.WholeStoreReason {
	case raw.WholeStoreReasonResumed:
		reason = ReasonResumed
	case raw.WholeStoreReasonRestoredFromBackup:
		reason = ReasonRestoredFromBackup
	case raw.WholeStoreReasonClosed:
		reason = ReasonClosed
	}
	return wholeStoreBatch(reason, s)
}

func wholeStoreBatch(reason WholeStoreReason, s *Store) ChangeBatch {
	return ChangeBatch{
		Kind:       ChangeWholeStore,
		Reason:     reason,
		Keys:       []string{},
		IsExternal: reason.isExternal(),
		store:      s,
	}
}

// HasChangeCandidate reports whether the batch may have changed the value of key: it names
// key, or its Kind is ChangeWholeStore.
func (b ChangeBatch) HasChangeCandidate(key string) bool {
	return b.Kind == ChangeWholeStore || slices.Contains(b.Keys, key)
}

// HasChangeCandidatesUnder reports whether the batch may have changed the value of prefix or of
// any key under it: it names such a key, or its Kind is ChangeWholeStore. Which keys are under
// prefix is as for Store.KeysUnder.
func (b ChangeBatch) HasChangeCandidatesUnder(prefix string, opts ...PrefixOption) bool {
	if b.Kind == ChangeWholeStore {
		return true
	}
	separator := "."
	if sep := resolvePrefixOptions(opts); sep != nil {
		separator = *sep
	}
	return slices.ContainsFunc(b.Keys, func(key string) bool {
		return key == prefix || prefix == "" || strings.HasPrefix(key, prefix+separator)
	})
}

// Contains reports whether key is in b.Keys. A ChangeWholeStore batch names no keys though any
// of them may have changed, so prefer HasChangeCandidate to decide what to read again.
func (b ChangeBatch) Contains(key string) bool { return slices.Contains(b.Keys, key) }

// Store returns the Store that emitted this batch.
func (b ChangeBatch) Store() *Store { return b.store }

func (b ChangeBatch) Bool(key string) (bool, bool)        { return b.store.Bool(key) }
func (b ChangeBatch) Int(key string) (int, bool)          { return b.store.Int(key) }
func (b ChangeBatch) Uint(key string) (uint, bool)        { return b.store.Uint(key) }
func (b ChangeBatch) Int32(key string) (int32, bool)      { return b.store.Int32(key) }
func (b ChangeBatch) Uint32(key string) (uint32, bool)    { return b.store.Uint32(key) }
func (b ChangeBatch) Int64(key string) (int64, bool)      { return b.store.Int64(key) }
func (b ChangeBatch) Uint64(key string) (uint64, bool)    { return b.store.Uint64(key) }
func (b ChangeBatch) Float32(key string) (float32, bool)  { return b.store.Float32(key) }
func (b ChangeBatch) Float64(key string) (float64, bool)  { return b.store.Float64(key) }
func (b ChangeBatch) String(key string) (string, bool)    { return b.store.String(key) }
func (b ChangeBatch) Bytes(key string) ([]byte, bool)     { return b.store.Bytes(key) }
func (b ChangeBatch) Strings(key string) ([]string, bool) { return b.store.Strings(key) }
func (b ChangeBatch) Number(key string) (int64, bool)     { return b.store.Number(key) }

func makeSubscription(
	s *Store,
	register func(cb raw.ChangeCallback, release raw.ContextRelease) raw.Subscription,
	fn func(ChangeBatch),
	onRelease func(),
) CancelFunc {
	var (
		subMu     sync.Mutex
		sub       raw.Subscription
		subSet    bool
		freed     bool
		cancelled atomic.Bool
	)

	cancel := func() {
		cancelled.Store(true)
		subMu.Lock()
		if !subSet || freed {
			subMu.Unlock()
			return
		}
		freed = true
		h := sub
		subMu.Unlock()
		raw.SubscriptionCancel(h)
	}

	rawSub := register(
		func(rb raw.ChangeBatch) {
			if cancelled.Load() {
				return
			}
			fn(makeChangeBatch(rb, s))
		},
		func() {
			// Called by the C library once no callback can run again (either after
			// SubscriptionCancel or after StoreClose). Release the C subscription
			// handle asynchronously so we never re-enter MMKV locks from inside release.
			if onRelease != nil {
				onRelease()
			}
			go cancel()
		},
	)
	runtime.KeepAlive(s)

	subMu.Lock()
	sub = rawSub
	subSet = true
	shouldFree := cancelled.Load() && !freed
	if shouldFree {
		freed = true
	}
	subMu.Unlock()

	if shouldFree {
		raw.SubscriptionCancel(rawSub)
	}

	return cancel
}

// Subscribe calls fn once for each change to the store's contents,
// until the returned CancelFunc is called or the store is closed.
func (s *Store) Subscribe(fn func(ChangeBatch)) CancelFunc {
	if fn == nil {
		return func() {}
	}
	return makeSubscription(s, func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
		return raw.StoreSubscribe(s.handle, cb, rel)
	}, fn, nil)
}

// SubscribeKey calls fn once for each change that may have changed key (a write or
// removal of key, here or in another process, or a ChangeWholeStore), until
// cancelled or closed.
func (s *Store) SubscribeKey(key string, fn func(ChangeBatch)) CancelFunc {
	if fn == nil {
		return func() {}
	}
	return makeSubscription(s, func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
		return raw.StoreSubscribeKey(s.handle, key, cb, rel)
	}, fn, nil)
}

// SubscribeUnder calls fn once for each operation that may have changed prefix
// or a key under it, until cancelled or closed.
func (s *Store) SubscribeUnder(prefix string, fn func(ChangeBatch), opts ...PrefixOption) CancelFunc {
	if fn == nil {
		return func() {}
	}
	sep := resolvePrefixOptions(opts)
	return makeSubscription(s, func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
		return raw.StoreSubscribeUnder(s.handle, prefix, sep, cb, rel)
	}, fn, nil)
}

func observeKey(s *Store, key string, notify func()) CancelFunc {
	notify()
	return s.SubscribeKey(key, func(ChangeBatch) { notify() })
}

// Observe calls fn immediately with the current value of key (typed as T) and
// again after each operation that may have changed it.
func Observe[T Value](s *Store, key string, fn func(value T, ok bool)) CancelFunc {
	if fn == nil {
		return func() {}
	}
	return observeKey(s, key, func() { fn(Get[T](s, key)) })
}

// ObserveConverted calls fn immediately with the current decoded value of key
// and again after each operation that may have changed it.
func ObserveConverted[T any](s *Store, key string, c Converter[T], fn func(value T, ok bool, err error)) CancelFunc {
	if fn == nil {
		return func() {}
	}
	return observeKey(s, key, func() { fn(GetConverted(s, key, c)) })
}

// Changes yields one ChangeBatch for each operation that changes the store.
//
// The subscription begins when Changes is called, so changes made before the
// first iteration step are not missed. Iteration ends when ctx is cancelled, the
// caller breaks out of the loop, or the store is closed, after a last batch for
// ReasonClosed.
//
// A consumer that falls behind misses no key, but receives the batches that are waiting merged by
// kind: one ChangeLocalKeys batch with every local key and one ChangeExternalKeys batch with
// every external key, each key once and in the order it first changed, and one ChangeWholeStore
// batch for each reason. A waiting ChangeWholeStore batch takes the place of waiting external
// keys, since it already says any key may have changed. Local keys are always delivered. The
// merged batches arrive in the order the first of each did.
func (s *Store) Changes(ctx context.Context) iter.Seq[ChangeBatch] {
	return s.changesSeq(ctx, func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
		return raw.StoreSubscribe(s.handle, cb, rel)
	})
}

// ChangesForKey yields batches for operations that may have changed key.
func (s *Store) ChangesForKey(ctx context.Context, key string) iter.Seq[ChangeBatch] {
	return s.changesSeq(ctx, func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
		return raw.StoreSubscribeKey(s.handle, key, cb, rel)
	})
}

// ChangesUnder yields batches for operations that may have changed prefix or
// any key under it.
func (s *Store) ChangesUnder(ctx context.Context, prefix string, opts ...PrefixOption) iter.Seq[ChangeBatch] {
	sep := resolvePrefixOptions(opts)
	return s.changesSeq(ctx, func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
		return raw.StoreSubscribeUnder(s.handle, prefix, sep, cb, rel)
	})
}

func (s *Store) changesSeq(
	ctx context.Context,
	register func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription,
) iter.Seq[ChangeBatch] {
	if s.Closed() || ctx.Err() != nil {
		return func(func(ChangeBatch) bool) {}
	}

	var (
		mu      sync.Mutex
		pending changeQueue
		done    bool
		wake    = make(chan struct{}, 1)
	)
	signal := func() {
		select {
		case wake <- struct{}{}:
		default:
		}
	}
	finish := func() {
		mu.Lock()
		done = true
		mu.Unlock()
		signal()
	}

	cancel := makeSubscription(
		s,
		register,
		func(b ChangeBatch) {
			mu.Lock()
			pending.add(b)
			mu.Unlock()
			signal()
		},
		// The library lets go of a listener once it has been given its last batch, which
		// for a closed store is the one that says so.
		finish,
	)
	if s.Closed() {
		// The store may have been closed before it had this listener to tell.
		finish()
	}

	stopAfter := context.AfterFunc(ctx, cancel)

	return func(yield func(ChangeBatch) bool) {
		defer func() {
			stopAfter()
			cancel()
		}()
		for ctx.Err() == nil {
			mu.Lock()
			batch, ok := pending.removeFirst(s)
			isDone := done
			mu.Unlock()

			if ok {
				if !yield(batch) {
					return
				}
				continue
			}
			if isDone {
				return
			}
			select {
			case <-wake:
			case <-ctx.Done():
				return
			}
		}
	}
}

// Values yields the current value of key (typed as T) and then each subsequent
// value as key changes. A slow consumer skips to the newest value. Iteration
// ends when ctx is cancelled, the caller breaks out of the loop, or s is closed.
func Values[T Value](ctx context.Context, s *Store, key string) iter.Seq2[T, bool] {
	return valuesSeq2(ctx, s, key, func() (T, bool) { return Get[T](s, key) })
}

// ValuesConverted yields the current decoded value of key and then each
// subsequent value as key changes. Missing values are yielded as (nil, nil),
// and decode errors as (nil, err).
func ValuesConverted[T any](ctx context.Context, s *Store, key string, c Converter[T]) iter.Seq2[*T, error] {
	return valuesSeq2(ctx, s, key, func() (*T, error) {
		v, ok, err := GetConverted(s, key, c)
		if err != nil || !ok {
			return nil, err
		}
		return &v, nil
	})
}

func valuesSeq2[A, B any](ctx context.Context, s *Store, key string, read func() (A, B)) iter.Seq2[A, B] {
	if s.Closed() || ctx.Err() != nil {
		return func(func(A, B) bool) {}
	}

	var (
		mu    sync.Mutex
		dirty = true
		done  bool
		wake  = make(chan struct{}, 1)
	)
	signal := func() {
		select {
		case wake <- struct{}{}:
		default:
		}
	}

	cancel := makeSubscription(
		s,
		func(cb raw.ChangeCallback, rel raw.ContextRelease) raw.Subscription {
			return raw.StoreSubscribeKey(s.handle, key, cb, rel)
		},
		func(ChangeBatch) {
			mu.Lock()
			if !done {
				dirty = true
			}
			mu.Unlock()
			signal()
		},
		func() {
			mu.Lock()
			done = true
			mu.Unlock()
			signal()
		},
	)

	stopAfter := context.AfterFunc(ctx, cancel)

	return func(yield func(A, B) bool) {
		defer func() {
			stopAfter()
			cancel()
		}()
		for {
			mu.Lock()
			shouldRead := dirty
			dirty = false
			isDone := done
			mu.Unlock()

			if shouldRead {
				if s.Closed() {
					return
				}
				if !s.Suspended() {
					a, b := read()
					if !yield(a, b) {
						return
					}
				}
				continue
			}

			if isDone || s.Closed() {
				return
			}
			select {
			case <-wake:
			case <-ctx.Done():
				return
			}
		}
	}
}
