package mhkv_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"reflect"
	"strings"
	"testing"
	"time"

	mhkv "github.com/mhayes853/mhkv/go"
	"github.com/mhayes853/mhkv/go/internal/raw"
)

const (
	writerDirectoryVariable = "MHKV_TEST_WRITER_DIRECTORY"
	writerKeysVariable      = "MHKV_TEST_WRITER_KEYS"
)

// TestWriterProcess is not a test of its own: writeFromAnotherProcess runs it in a process of
// its own to write a store that the test process has open.
func TestWriterProcess(t *testing.T) {
	dir := os.Getenv(writerDirectoryVariable)
	if dir == "" {
		t.Skip("only runs in a process that writeFromAnotherProcess starts")
	}
	store, err := mhkv.Open(mhkv.Config{Directory: dir, Mode: mhkv.ModeMultiProcess})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer store.Close()
	for _, key := range strings.Split(os.Getenv(writerKeysVariable), ",") {
		if !store.SetString(key, "from another process") {
			t.Fatalf("write of %q failed", key)
		}
	}
}

func writeFromAnotherProcess(t *testing.T, dir string, keys ...string) {
	t.Helper()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command(executable, "-test.run=^TestWriterProcess$")
	command.Env = append(os.Environ(), writerDirectoryVariable+"="+dir, writerKeysVariable+"="+strings.Join(keys, ","))
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("writer process: %v\n%s", err, output)
	}
}

func openMultiProcess(t *testing.T, changes mhkv.ExternalChanges) (*mhkv.Store, string) {
	t.Helper()
	dir := t.TempDir()
	store, err := mhkv.Open(mhkv.Config{Directory: dir, Mode: mhkv.ModeMultiProcess, ExternalChanges: changes})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store, dir
}

func TestExternalChangesReachAnIdleStore(t *testing.T) {
	for name, changes := range map[string]mhkv.ExternalChanges{
		"default":                       mhkv.ExternalChangesDefault,
		"notifications only":            mhkv.ExternalChangesNotificationsOnly,
		"polling":                       mhkv.ExternalChangesPolling(20 * time.Millisecond),
		"polling without notifications": mhkv.ExternalChangesPolling(20*time.Millisecond, mhkv.WithoutNotifications()),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, dir := openMultiProcess(t, changes)
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			seq := store.Changes(ctx)
			writeFromAnotherProcess(t, dir, "key")
			for batch := range seq {
				if batch.Kind != mhkv.ChangeExternalKeys || !batch.IsExternal || !batch.HasChangeCandidate("key") {
					t.Fatalf("batch = %+v, want the external key", batch)
				}
				if v, ok := batch.String("key"); !ok || v != "from another process" {
					t.Fatalf("value = (%q, %v)", v, ok)
				}
				return
			}
			t.Fatal("the store never noticed the other process's write")
		})
	}
}

func TestAManualStoreNoticesExternalChangesOnceChecked(t *testing.T) {
	t.Parallel()
	store, dir := openMultiProcess(t, mhkv.ExternalChangesManual)
	batches := make(chan mhkv.ChangeBatch, 10)
	defer store.Subscribe(func(b mhkv.ChangeBatch) { batches <- b })()

	writeFromAnotherProcess(t, dir, "key")
	select {
	case batch := <-batches:
		t.Fatalf("a manual store noticed %+v by itself", batch)
	case <-time.After(time.Second): // Four times the default polling interval.
	}
	store.CheckForExternalChanges()
	select {
	case batch := <-batches:
		if batch.Kind != mhkv.ChangeExternalKeys || !reflect.DeepEqual(batch.Keys, []string{"key"}) {
			t.Fatalf("batch = %+v, want the external key", batch)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the check found nothing")
	}
}

func TestChangesMergesWaitingBatchesByKind(t *testing.T) {
	t.Parallel()
	store, dir := openMultiProcess(t, mhkv.ExternalChangesManual)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	type change struct {
		Kind   mhkv.ChangeKind
		Reason mhkv.WholeStoreReason
		Keys   string
	}
	var got []change
	seq := store.Changes(ctx)
	store.SetString("b", "1")
	writeFromAnotherProcess(t, dir, "x")
	store.CheckForExternalChanges()
	store.SetString("a", "1")
	store.SetString("b", "2")

	step := 0
	for batch := range seq {
		got = append(got, change{batch.Kind, batch.Reason, strings.Join(batch.Keys, ",")})
		step++
		switch step {
		case 2:
			// Both waiting batches were taken. The external keys that wait now are dropped once
			// the store is resumed, and the local ones are not.
			writeFromAnotherProcess(t, dir, "y")
			store.CheckForExternalChanges()
			store.SetString("c", "1")
			if err := store.Suspend(); err != nil {
				t.Fatalf("Suspend: %v", err)
			}
			store.Resume()
		case 4:
			if err := store.Close(); err != nil {
				t.Fatalf("Close: %v", err)
			}
		}
	}
	want := []change{
		{mhkv.ChangeLocalKeys, mhkv.ReasonNone, "b,a"},
		{mhkv.ChangeExternalKeys, mhkv.ReasonNone, "x"},
		{mhkv.ChangeLocalKeys, mhkv.ReasonNone, "c"},
		{mhkv.ChangeWholeStore, mhkv.ReasonResumed, ""},
		{mhkv.ChangeWholeStore, mhkv.ReasonClosed, ""},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %v\nwant %v", got, want)
	}
	if ctx.Err() != nil {
		t.Fatal("Changes did not end when the store was closed")
	}
}

func TestChangesEndsWithTheBatchOfAClose(t *testing.T) {
	// The close races with the loop, which must be given its batch wherever it is.
	for range 50 {
		store := openTestStore(t)
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		seq := store.ChangesUnder(ctx, "settings")
		go func() { _ = store.Close() }()
		var reasons []mhkv.WholeStoreReason
		for batch := range seq {
			reasons = append(reasons, batch.Reason)
		}
		if !reflect.DeepEqual(reasons, []mhkv.WholeStoreReason{mhkv.ReasonClosed}) {
			t.Fatalf("reasons = %v, want only closed (context: %v)", reasons, ctx.Err())
		}
		for range store.Changes(ctx) {
			t.Fatal("a closed store has no changes")
		}
		cancel()
	}
}

func TestChangesEndsWhenItsContextIsCancelled(t *testing.T) {
	store := openTestStore(t)
	ctx, cancel := context.WithCancel(context.Background())
	seq := store.Changes(ctx)
	store.SetString("a", "1")
	cancel()
	for batch := range seq {
		t.Fatalf("got %+v after the context was cancelled", batch)
	}
}

func TestInvalidIntervalsFailTheOpen(t *testing.T) {
	for _, interval := range []time.Duration{0, -time.Second} {
		for name, cfg := range map[string]mhkv.Config{
			"compaction":   {Compaction: mhkv.CompactionOpportunisticAfter(interval)},
			"polling":      {ExternalChanges: mhkv.ExternalChangesPolling(interval)},
			"polling only": {ExternalChanges: mhkv.ExternalChangesPolling(interval, mhkv.WithoutNotifications())},
		} {
			for _, mode := range []mhkv.Mode{mhkv.ModeSingleProcess, mhkv.ModeMultiProcess} {
				cfg.Directory, cfg.Mode = t.TempDir(), mode
				if _, err := mhkv.Open(cfg); !errors.Is(err, mhkv.StatusInvalidArgument) {
					t.Errorf("%s every %v: got %v, want StatusInvalidArgument", name, interval, err)
				}
			}
		}
	}
}

func TestAnIdleStoreReclaimsSpaceOnlyWhenAskedTo(t *testing.T) {
	t.Parallel()
	open := func(compaction mhkv.Compaction) *mhkv.Store {
		store, err := mhkv.Open(mhkv.Config{
			Directory: t.TempDir(), Mode: mhkv.ModeSingleProcess, Compaction: compaction,
		})
		if err != nil {
			t.Fatalf("Open: %v", err)
		}
		t.Cleanup(func() { _ = store.Close() })
		return store
	}
	opportunistic := map[string]*mhkv.Store{
		"opportunistic":             open(mhkv.CompactionOpportunistic),
		"opportunistic after 10 ms": open(mhkv.CompactionOpportunisticAfter(10 * time.Millisecond)),
	}
	onDemand := open(mhkv.CompactionOnDemand)

	// Overwriting one value fills most of the file with space that can be reclaimed.
	fill := func(store *mhkv.Store) {
		size := store.ByteSize()
		for i := range 5 {
			if !store.SetBytes("key", bytesOf(byte(i), size/6)) {
				t.Fatal("write failed")
			}
		}
		if store.UsedByteSize() <= size/2 {
			t.Fatalf("only %d of %d bytes are used", store.UsedByteSize(), size)
		}
	}
	fill(onDemand)
	for _, store := range opportunistic {
		fill(store)
	}
	for name, store := range opportunistic {
		// Asking for a size is activity too, so leave the store alone for longer than either
		// idle time before asking again.
		time.Sleep(time.Second)
		size := store.ByteSize()
		for limit := time.Now().Add(20 * time.Second); store.UsedByteSize() > size/2; time.Sleep(time.Second) {
			if time.Now().After(limit) {
				t.Fatalf("%s: still uses %d of %d bytes", name, store.UsedByteSize(), size)
			}
		}
		if store.ByteSize() != size {
			t.Errorf("%s: the file went from %d to %d bytes", name, size, store.ByteSize())
		}
		if v, ok := store.Bytes("key"); !ok || !reflect.DeepEqual(v, bytesOf(4, size/6)) {
			t.Errorf("%s: the value was lost", name)
		}
	}
	if onDemand.UsedByteSize() <= onDemand.ByteSize()/2 {
		t.Error("a store that compacts on demand reclaimed space while idle")
	}
}

func bytesOf(b byte, count int) []byte {
	value := make([]byte, count)
	for i := range value {
		value[i] = b
	}
	return value
}

// The candidate checks are written in Go, so they are held to the answers of the C interface.
func TestChangeCandidates(t *testing.T) {
	names := []string{"", "a", "settings", "settings.theme", "settings/theme", "settingsTheme", "set"}
	batches := []mhkv.ChangeBatch{
		{Kind: mhkv.ChangeLocalKeys, Keys: []string{"a", "settings.theme"}},
		{Kind: mhkv.ChangeExternalKeys, Keys: []string{"settings/theme"}, IsExternal: true},
		{Kind: mhkv.ChangeExternalKeys, Keys: []string{"settings"}, IsExternal: true},
		{Kind: mhkv.ChangeLocalKeys, Keys: []string{}},
		{Kind: mhkv.ChangeWholeStore, Reason: mhkv.ReasonClosed},
	}
	for _, batch := range batches {
		rawBatch := raw.ChangeBatch{Kind: raw.ChangeKind(batch.Kind), Keys: batch.Keys}
		for _, name := range names {
			if got, want := batch.HasChangeCandidate(name), raw.ChangeBatchHasChangeCandidate(rawBatch, name); got != want {
				t.Errorf("%v %v HasChangeCandidate(%q) = %v, want %v", batch.Kind, batch.Keys, name, got, want)
			}
			if got, want := batch.HasChangeCandidatesUnder(name), raw.ChangeBatchHasChangeCandidatesUnder(rawBatch, name, nil); got != want {
				t.Errorf("%v %v HasChangeCandidatesUnder(%q) = %v, want %v", batch.Kind, batch.Keys, name, got, want)
			}
			for _, sep := range []string{"", ".", "/"} {
				got := batch.HasChangeCandidatesUnder(name, mhkv.WithSeparator(sep))
				if want := raw.ChangeBatchHasChangeCandidatesUnder(rawBatch, name, &sep); got != want {
					t.Errorf("%v %v HasChangeCandidatesUnder(%q, %q) = %v, want %v", batch.Kind, batch.Keys, name, sep, got, want)
				}
			}
		}
	}
	local := batches[0]
	if !local.HasChangeCandidate("a") || local.HasChangeCandidate("settings") || !local.HasChangeCandidatesUnder("settings") ||
		local.HasChangeCandidatesUnder("settings", mhkv.WithSeparator("/")) || !batches[4].HasChangeCandidate("anything") {
		t.Error("the candidates of a batch are its keys, or any key for a whole-store batch")
	}
}
