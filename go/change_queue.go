package mhkv

import "slices"

// changeQueue holds the changes waiting for a consumer of Store.Changes, merged so that at most
// one batch of each kind waits. It is the ChangeQueue of the Swift package, and merges as that
// does, so however much is waiting, it holds each key of the store at most twice.
type changeQueue struct {
	// The kinds and reasons of the waiting batches, in the order the first of each came.
	waiting      []queuedChange
	localKeys    queuedKeys
	externalKeys queuedKeys
}

type queuedChange struct {
	kind   ChangeKind
	reason WholeStoreReason
}

// queuedKeys holds the keys of a waiting batch, each once, in the order they first changed.
type queuedKeys struct {
	list []string
	seen map[string]struct{}
}

// add adds the keys that are not here yet, and reports whether these are the first.
func (q *queuedKeys) add(keys []string) bool {
	wasEmpty := len(q.list) == 0
	if q.seen == nil {
		q.seen = make(map[string]struct{}, len(keys))
	}
	for _, key := range keys {
		if _, ok := q.seen[key]; !ok {
			q.seen[key] = struct{}{}
			q.list = append(q.list, key)
		}
	}
	return wasEmpty && len(q.list) > 0
}

func (q *changeQueue) add(b ChangeBatch) {
	change := queuedChange{kind: b.Kind, reason: b.Reason}
	switch b.Kind {
	case ChangeLocalKeys:
		if q.localKeys.add(b.Keys) {
			q.waiting = append(q.waiting, change)
		}
	case ChangeExternalKeys:
		hasWholeStore := slices.ContainsFunc(q.waiting, func(c queuedChange) bool {
			return c.kind == ChangeWholeStore
		})
		if !hasWholeStore && q.externalKeys.add(b.Keys) {
			q.waiting = append(q.waiting, change)
		}
	case ChangeWholeStore:
		if slices.Contains(q.waiting, change) {
			return
		}
		q.waiting = slices.DeleteFunc(q.waiting, func(c queuedChange) bool {
			return c.kind == ChangeExternalKeys
		})
		q.externalKeys = queuedKeys{}
		q.waiting = append(q.waiting, change)
	}
}

// removeFirst removes and returns the batch that has waited longest, as one of store.
func (q *changeQueue) removeFirst(store *Store) (batch ChangeBatch, ok bool) {
	if len(q.waiting) == 0 {
		return ChangeBatch{}, false
	}
	first := q.waiting[0]
	q.waiting = q.waiting[1:]
	switch first.kind {
	case ChangeLocalKeys:
		batch = ChangeBatch{Kind: ChangeLocalKeys, Keys: q.localKeys.list, store: store}
		q.localKeys = queuedKeys{}
	case ChangeExternalKeys:
		batch = ChangeBatch{Kind: ChangeExternalKeys, Keys: q.externalKeys.list, IsExternal: true, store: store}
		q.externalKeys = queuedKeys{}
	default:
		batch = wholeStoreBatch(first.reason, store)
	}
	return batch, true
}
