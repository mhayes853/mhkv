package mhkv_test

import (
	"context"
	"errors"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	mhkv "github.com/mhayes853/mhkv/go"
)

func TestExclusiveLockSemantics(t *testing.T) {
	dir := t.TempDir()
	s1, err := mhkv.Open(mhkv.Config{Directory: dir, Mode: mhkv.ModeMultiProcess, ID: "locktest"})
	if err != nil {
		t.Fatalf("open s1: %v", err)
	}
	defer s1.Close()

	s2, err := mhkv.Open(mhkv.Config{Directory: dir, Mode: mhkv.ModeMultiProcess, ID: "locktest"})
	if err != nil {
		t.Fatalf("open s2: %v", err)
	}
	defer s2.Close()

	// Coalesces multiple writes into one listener batch, supports recursion.
	var batchesMu sync.Mutex
	var batches []mhkv.ChangeBatch
	cancel := s1.Subscribe(func(b mhkv.ChangeBatch) {
		batchesMu.Lock()
		batches = append(batches, b)
		batchesMu.Unlock()
	})
	defer cancel()

	locked, err := s1.Exclusive(func() error {
		s1.SetInt64("a", 1)
		innerLocked, innerErr := s1.Exclusive(func() error {
			s1.SetInt64("b", 2)
			return nil
		})
		if !innerLocked || innerErr != nil {
			t.Errorf("inner Exclusive = (%v, %v)", innerLocked, innerErr)
		}
		// Close and Suspend inside Exclusive return ErrLocked (same handle AND second handle over same files).
		if err := s1.Close(); !errors.Is(err, mhkv.ErrLocked) {
			t.Errorf("s1.Close inside Exclusive = %v, want ErrLocked", err)
		}
		if err := s2.Close(); !errors.Is(err, mhkv.ErrLocked) {
			t.Errorf("s2.Close inside Exclusive = %v, want ErrLocked", err)
		}
		if err := s1.Suspend(); !errors.Is(err, mhkv.ErrLocked) {
			t.Errorf("s1.Suspend inside Exclusive = %v, want ErrLocked", err)
		}
		return nil
	})
	if !locked || err != nil {
		t.Fatalf("Exclusive = (%v, %v)", locked, err)
	}
	batchesMu.Lock()
	gotBatches := slices.Clone(batches)
	batchesMu.Unlock()
	if len(gotBatches) != 1 {
		t.Fatalf("expected 1 coalesced batch, got %d", len(gotBatches))
	}
	keys := slices.Clone(gotBatches[0].Keys)
	slices.Sort(keys)
	if !slices.Equal(keys, []string{"a", "b"}) {
		t.Fatalf("batch keys = %v, want [a b]", keys)
	}

	// Error returned by fn is propagated and lock is released.
	sentinel := errors.New("boom")
	locked, err = s1.Exclusive(func() error {
		s1.SetInt64("c", 3)
		return sentinel
	})
	if !locked || !errors.Is(err, sentinel) {
		t.Fatalf("Exclusive error = (%v, %v)", locked, err)
	}

	// Panic inside fn unwinds cleanly on Go side and releases lock.
	func() {
		defer func() {
			if r := recover(); r != "test-panic" {
				t.Fatalf("expected recovered panic, got %v", r)
			}
		}()
		_, _ = s1.Exclusive(func() error {
			panic("test-panic")
		})
	}()
	// Store is still usable after panic (lock was released).
	if !s1.SetInt64("afterPanic", 4) {
		t.Fatal("store unusable after panic inside Exclusive")
	}

	// Suspended store returns locked=false and does not invoke fn.
	if err := s1.Suspend(); err != nil {
		t.Fatalf("Suspend: %v", err)
	}
	ran := false
	locked, err = s1.Exclusive(func() error {
		ran = true
		return nil
	})
	if locked || err != nil || ran {
		t.Fatalf("suspended Exclusive = (locked=%v, err=%v, ran=%v)", locked, err, ran)
	}
	s1.Resume()

	// Concurrent Close from another goroutine waits for Exclusive to finish.
	entered := make(chan struct{})
	release := make(chan struct{})
	closeDone := make(chan error, 1)

	go func() {
		<-entered
		closeDone <- s1.Close()
	}()

	locked, err = s1.Exclusive(func() error {
		close(entered)
		time.Sleep(30 * time.Millisecond)
		s1.SetString("beforeClose", "ok")
		close(release)
		return nil
	})
	<-release
	if !locked || err != nil {
		t.Fatalf("Exclusive before concurrent Close = (%v, %v)", locked, err)
	}
	if err := <-closeDone; err != nil {
		t.Fatalf("concurrent Close = %v", err)
	}

	// Closed store returns locked=false and does not invoke fn.
	ran = false
	locked, err = s1.Exclusive(func() error {
		ran = true
		return nil
	})
	if locked || err != nil || ran {
		t.Fatalf("closed Exclusive = (locked=%v, err=%v, ran=%v)", locked, err, ran)
	}
}

func TestTwoHandlesAndSubscriptions(t *testing.T) {
	dir := t.TempDir()
	s1, err := mhkv.Open(mhkv.Config{Directory: dir, Mode: mhkv.ModeSingleProcess, ID: "two"})
	if err != nil {
		t.Fatalf("open s1: %v", err)
	}
	defer s1.Close()

	s2, err := mhkv.Open(mhkv.Config{Directory: dir, Mode: mhkv.ModeSingleProcess, ID: "two"})
	if err != nil {
		t.Fatalf("open s2: %v", err)
	}
	defer s2.Close()

	// Listener on s1 hears changes made through s2.
	var received []mhkv.ChangeBatch
	var mu sync.Mutex
	cancel := s1.Subscribe(func(b mhkv.ChangeBatch) {
		mu.Lock()
		received = append(received, b)
		mu.Unlock()
	})

	s2.SetString("greeting", "hi")
	mu.Lock()
	if len(received) != 1 || !received[0].Contains("greeting") {
		mu.Unlock()
		t.Fatalf("expected batch for greeting, got %+v", received)
	}
	// Batch is copied and remains readable after callback returns.
	savedBatch := received[0]
	mu.Unlock()

	if v, ok := savedBatch.String("greeting"); !ok || v != "hi" {
		t.Fatalf("savedBatch.String = (%q, %v)", v, ok)
	}

	// Cancelling twice is harmless, and stops further notifications.
	cancel()
	cancel()
	s2.SetString("greeting", "bye")
	mu.Lock()
	if len(received) != 1 {
		mu.Unlock()
		t.Fatalf("cancelled listener still called: %d", len(received))
	}
	mu.Unlock()

	// SubscribeKey and SubscribeUnder.
	var keyHits int
	cancelKey := s1.SubscribeKey("target", func(b mhkv.ChangeBatch) {
		if b.Contains("target") {
			keyHits++
		}
	})
	defer cancelKey()

	var underKeys [][]string
	cancelUnder := s1.SubscribeUnder("cfg", func(b mhkv.ChangeBatch) {
		underKeys = append(underKeys, b.Keys)
	})
	defer cancelUnder()

	s1.SetString("other", "1")
	s1.SetString("target", "2")
	s1.SetString("cfg.a", "3")
	s1.SetString("cfgOther", "4")

	if keyHits != 1 {
		t.Fatalf("SubscribeKey hits = %d, want 1", keyHits)
	}
	if len(underKeys) != 1 || !slices.Equal(underKeys[0], []string{"cfg.a"}) {
		t.Fatalf("SubscribeUnder got %v, want [[cfg.a]]", underKeys)
	}

	// Cancelling a subscription from inside its own callback is safe.
	var selfHits atomic.Int32
	var selfCancel mhkv.CancelFunc
	selfCancel = s1.Subscribe(func(b mhkv.ChangeBatch) {
		selfHits.Add(1)
		selfCancel()
	})
	s1.SetString("self1", "a")
	s1.SetString("self2", "b")
	if selfHits.Load() != 1 {
		t.Fatalf("self-cancelling listener hits = %d, want 1", selfHits.Load())
	}

	// Callback panic is recovered without crashing across C boundary.
	var panics []any
	mhkv.SetCallbackPanicHandler(func(r any) {
		panics = append(panics, r)
	})
	defer mhkv.SetCallbackPanicHandler(nil)

	cancelPanic := s1.Subscribe(func(mhkv.ChangeBatch) {
		panic("listener-boom")
	})
	defer cancelPanic()
	s1.SetString("triggerPanic", "yes")
	if len(panics) != 1 || panics[0] != "listener-boom" {
		t.Fatalf("expected recovered callback panic, got %v", panics)
	}

	// Closing store while listeners are attached delivers a final batch that says so and stops.
	var closeBatches atomic.Int32
	_ = s1.Subscribe(func(b mhkv.ChangeBatch) {
		if b.Kind == mhkv.ChangeWholeStore && b.Reason == mhkv.ReasonClosed && !b.IsExternal {
			closeBatches.Add(1)
		}
	})
	if err := s1.Close(); err != nil {
		t.Fatalf("Close with active listeners: %v", err)
	}
	if closeBatches.Load() != 1 {
		t.Fatalf("batches of a Close = %d, want 1", closeBatches.Load())
	}
}

func TestObserveAndIterSequences(t *testing.T) {
	store := openTestStore(t)

	// Key.Observe delivers initial value and updates.
	volKey := mhkv.NewKey[float64]("volume").WithDefault(0.5)
	var observed []float64
	cancelObs := volKey.Observe(store, func(v float64, ok bool) {
		observed = append(observed, v)
	})
	volKey.Set(store, 0.9)
	volKey.Remove(store)
	cancelObs()
	volKey.Set(store, 0.1)
	if !slices.Equal(observed, []float64{0.5, 0.9, 0.5}) {
		t.Fatalf("observed = %v, want [0.5 0.9 0.5]", observed)
	}

	// Changes(ctx) coalesces writes before the first iteration step and stops on break.
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	seq := store.Changes(ctx)
	store.SetString("k1", "a")
	store.SetString("k2", "b")

	var gotBatch mhkv.ChangeBatch
	for b := range seq {
		gotBatch = b
		break
	}
	if gotBatch.Kind != mhkv.ChangeLocalKeys || !slices.Equal(gotBatch.Keys, []string{"k1", "k2"}) {
		t.Fatalf("coalesced Changes batch = %+v, want the local keys [k1 k2]", gotBatch)
	}

	// The local keys that wait are kept beside the whole-store batch of a restore.
	backup := t.TempDir()
	if err := store.BackUp(backup); err != nil {
		t.Fatalf("BackUp: %v", err)
	}
	seq = store.Changes(ctx)
	store.SetString("k3", "c")
	if restored, err := store.Restore(backup); !restored || err != nil {
		t.Fatalf("Restore = (%v, %v)", restored, err)
	}
	var batches []mhkv.ChangeBatch
	for b := range seq {
		if batches = append(batches, b); len(batches) == 2 {
			break
		}
	}
	if len(batches) != 2 || batches[0].Kind != mhkv.ChangeLocalKeys || !slices.Equal(batches[0].Keys, []string{"k3"}) {
		t.Fatalf("batches after a write and a restore = %+v, want the local key k3 first", batches)
	}
	if b := batches[1]; b.Kind != mhkv.ChangeWholeStore || b.Reason != mhkv.ReasonRestoredFromBackup || len(b.Keys) != 0 || b.IsExternal {
		t.Fatalf("batch of a restore = %+v", b)
	}

	// Key.Values(ctx, store) yields initial value, subsequent updates, and ends on store.Close().
	nameKey := mhkv.NewKey[string]("name")
	nameKey.Set(store, "alice")

	valCtx, valCancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer valCancel()
	valSeq := nameKey.Values(valCtx, store)

	var seen []string
	done := make(chan struct{})
	go func() {
		defer close(done)
		for v, ok := range valSeq {
			if ok {
				seen = append(seen, v)
			}
			if v == "alice" {
				nameKey.Set(store, "bob")
			} else if v == "bob" {
				_ = store.Close()
			}
		}
	}()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Values sequence did not terminate after store.Close()")
	}
	if !slices.Equal(seen, []string{"alice", "bob"}) {
		t.Fatalf("Values seen = %v, want [alice bob]", seen)
	}

	// ConvertedKey.Values yields decoded pointers and errors.
	store2 := openTestStore(t)
	cfgKey := mhkv.NewConvertedKey("cfg", mhkv.JSON[settings]())
	cfgSeq := cfgKey.Values(valCtx, store2)
	var events []string
	step := 0
	for val, err := range cfgSeq {
		switch {
		case err != nil:
			events = append(events, "err")
		case val == nil:
			events = append(events, "nil")
		default:
			events = append(events, val.Theme)
		}
		step++
		if step == 1 {
			_, _ = cfgKey.Set(store2, settings{Theme: "dark"})
		} else if step == 2 {
			store2.SetString("cfg", "{bad-json")
		} else {
			break
		}
	}
	if !slices.Equal(events, []string{"nil", "dark", "err"}) {
		t.Fatalf("ConvertedKey.Values events = %v, want [nil dark err]", events)
	}
}
