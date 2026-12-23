package raw_test

import (
	"runtime"
	"testing"

	"github.com/mhayes853/swift-mmkv/go/internal/raw"
)

func TestStoreWithExclusiveLockRePanicsOnCallerSide(t *testing.T) {
	cfg := raw.ConfigurationCreateTemporary()
	defer raw.ConfigurationDestroy(cfg)
	store, status := raw.StoreOpen(cfg)
	if status != raw.StatusOK {
		t.Fatalf("StoreOpen status = %d", status)
	}
	defer func() {
		raw.StoreClose(store)
		raw.StoreDestroy(store)
	}()

	var recovered any
	func() {
		defer func() { recovered = recover() }()
		raw.StoreWithExclusiveLock(store, func(s raw.Store) {
			raw.StoreSetInt64(s, "k", 7, raw.ExpiryDefault)
			panic("raw-lock-panic")
		})
	}()
	if recovered != "raw-lock-panic" {
		t.Fatalf("recovered = %v, want raw-lock-panic", recovered)
	}
	if v, ok := raw.StoreGetInt64(store, "k"); !ok || v != 7 {
		t.Fatalf("StoreGetInt64 = (%d, %v), want (7, true)", v, ok)
	}
}

func TestUnlockExclusiveReturnsFalseWithoutLock(t *testing.T) {
	cfg := raw.ConfigurationCreateTemporary()
	defer raw.ConfigurationDestroy(cfg)
	store, status := raw.StoreOpen(cfg)
	if status != raw.StatusOK {
		t.Fatalf("StoreOpen status = %d", status)
	}
	defer func() {
		raw.StoreClose(store)
		raw.StoreDestroy(store)
	}()

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	if raw.StoreUnlockExclusive(store) {
		t.Fatal("StoreUnlockExclusive should return false when thread holds no lock")
	}
	if !raw.StoreLockExclusive(store) {
		t.Fatal("StoreLockExclusive should return true")
	}
	if !raw.StoreUnlockExclusive(store) {
		t.Fatal("StoreUnlockExclusive should return true after lock")
	}
	if raw.StoreUnlockExclusive(store) {
		t.Fatal("second StoreUnlockExclusive should return false")
	}
}

func TestChangeCandidates(t *testing.T) {
	named := raw.ChangeBatch{Kind: raw.ChangeLocalKeys, WholeStoreReason: raw.WholeStoreReasonNone, Keys: []string{"a", "settings/theme"}}
	if !raw.ChangeBatchHasChangeCandidate(named, "a") || raw.ChangeBatchHasChangeCandidate(named, "b") {
		t.Fatal("a batch of keys should have those keys alone as candidates")
	}
	slash := "/"
	if !raw.ChangeBatchHasChangeCandidatesUnder(named, "settings", &slash) {
		t.Fatal("settings/theme is under settings with the separator /")
	}
	if raw.ChangeBatchHasChangeCandidatesUnder(named, "settings", nil) {
		t.Fatal("settings/theme is not under settings with the default separator")
	}
	whole := raw.ChangeBatch{Kind: raw.ChangeWholeStore, WholeStoreReason: raw.WholeStoreReasonClosed}
	if !raw.ChangeBatchHasChangeCandidate(whole, "b") || !raw.ChangeBatchHasChangeCandidatesUnder(whole, "b", nil) {
		t.Fatal("any key is a candidate of a whole-store batch")
	}
}

func TestExternalChangesConfiguration(t *testing.T) {
	for name, test := range map[string]struct {
		value raw.ExternalChanges
		want  raw.Status
	}{
		"default":            {raw.ExternalChangesDefault, raw.StatusOK},
		"notifications only": {raw.ExternalChangesNotificationsOnly(), raw.StatusOK},
		"polling":            {raw.ExternalChangesPolling(0.5, false), raw.StatusOK},
		"manual":             {raw.ExternalChangesManual(), raw.StatusOK},
		"invalid interval":   {raw.ExternalChangesPolling(-1, true), raw.StatusInvalidArgument},
	} {
		t.Run(name, func(t *testing.T) {
			cfg := raw.ConfigurationCreate(t.TempDir(), raw.ModeMultiProcess)
			defer raw.ConfigurationDestroy(cfg)
			raw.ConfigurationSetExternalChanges(cfg, test.value)
			store, status := raw.StoreOpen(cfg)
			if status != test.want {
				t.Fatalf("StoreOpen status = %d, want %d", status, test.want)
			}
			if status == raw.StatusOK {
				raw.StoreClose(store)
				raw.StoreDestroy(store)
			}
		})
	}
}
