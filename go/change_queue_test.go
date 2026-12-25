package mhkv

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/mhayes853/mhkv/go/internal/raw"
)

func TestChangeQueueMergesByKind(t *testing.T) {
	local := func(keys ...string) ChangeBatch { return ChangeBatch{Kind: ChangeLocalKeys, Keys: keys} }
	external := func(keys ...string) ChangeBatch {
		return ChangeBatch{Kind: ChangeExternalKeys, Keys: keys, IsExternal: true}
	}
	whole := func(reason WholeStoreReason) ChangeBatch { return wholeStoreBatch(reason, nil) }

	for name, test := range map[string]struct {
		add  []ChangeBatch
		want []string
	}{
		"nothing": {},
		"no keys": {[]ChangeBatch{local(), external()}, nil},
		"each key once, in the order it first changed": {
			[]ChangeBatch{local("b", "a"), local("a", "c"), local("b")},
			[]string{"local-keys b,a,c"},
		},
		"local and external keys apart, in the order of the first": {
			[]ChangeBatch{external("x"), local("a"), external("a", "x"), local("b")},
			[]string{"external-keys x,a external", "local-keys a,b"},
		},
		"a whole-store batch takes the place of external keys": {
			[]ChangeBatch{external("x"), local("a"), whole(ReasonExternalChange), external("y")},
			[]string{"local-keys a", "whole-store external-change external"},
		},
		"local keys are kept after a whole-store batch": {
			[]ChangeBatch{whole(ReasonRestoredFromBackup), local("a")},
			[]string{"whole-store restored-from-backup", "local-keys a"},
		},
		"one whole-store batch for each reason": {
			[]ChangeBatch{whole(ReasonResumed), whole(ReasonClosed), whole(ReasonResumed)},
			[]string{"whole-store resumed external", "whole-store closed"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			var queue changeQueue
			// Emptying the queue leaves it as it was when new.
			for range 2 {
				for _, batch := range test.add {
					queue.add(batch)
				}
				var got []string
				for {
					batch, ok := queue.removeFirst(nil)
					if !ok {
						break
					}
					got = append(got, describeBatch(batch))
				}
				if !reflect.DeepEqual(got, test.want) {
					t.Fatalf("got %q, want %q", got, test.want)
				}
			}
		})
	}
}

func TestChangeQueueKeepsMergingWhatStillWaits(t *testing.T) {
	var queue changeQueue
	queue.add(ChangeBatch{Kind: ChangeLocalKeys, Keys: []string{"a"}})
	queue.add(ChangeBatch{Kind: ChangeExternalKeys, Keys: []string{"x"}, IsExternal: true})
	first, _ := queue.removeFirst(nil)
	queue.add(ChangeBatch{Kind: ChangeLocalKeys, Keys: []string{"a"}})
	queue.add(ChangeBatch{Kind: ChangeExternalKeys, Keys: []string{"y"}, IsExternal: true})
	second, _ := queue.removeFirst(nil)
	third, _ := queue.removeFirst(nil)
	got := []string{describeBatch(first), describeBatch(second), describeBatch(third)}
	want := []string{"local-keys a", "external-keys x,y external", "local-keys a"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestBatchesOfALaterLibrary(t *testing.T) {
	for name, batch := range map[string]raw.ChangeBatch{
		"unknown reason": {Kind: raw.ChangeWholeStore, WholeStoreReason: 99},
		"unknown kind":   {Kind: 99, WholeStoreReason: raw.WholeStoreReasonNone, Keys: []string{"a"}},
	} {
		if got := describeBatch(makeChangeBatch(batch, nil)); got != "whole-store external-change external" {
			t.Errorf("%s = %q, want an external change of the whole store", name, got)
		}
	}
}

func describeBatch(b ChangeBatch) string {
	words := []string{b.Kind.String()}
	if b.Kind == ChangeWholeStore {
		words = append(words, b.Reason.String())
	} else if b.Reason != ReasonNone {
		words = append(words, fmt.Sprintf("unexpected reason %s", b.Reason))
	}
	if len(b.Keys) > 0 {
		words = append(words, strings.Join(b.Keys, ","))
	}
	if b.IsExternal {
		words = append(words, "external")
	}
	return strings.Join(words, " ")
}
