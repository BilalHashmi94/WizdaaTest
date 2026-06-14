# ADR 001 — Optimistic-Write Reconciliation Strategy

**Status:** Accepted  
**Date:** 2026-06-14  
**Deciders:** Module 2 design

---

## Context

The ExampleHR Time-Off frontend must maintain a locally coherent view of HCM balance cells while:

1. Applying optimistic decrements immediately so the employee sees instant feedback.
2. Verifying every write via an authoritative GET before showing "approved."
3. Reconciling background corpus refreshes that arrive concurrently with in-flight writes.
4. Serializing multiple writes to the same cell so no day-balance is double-spent.

HCM has two documented failure modes that make this non-trivial:

- **Silent-wrong:** returns HTTP 200 but does not apply the mutation.
- **External mutation (anniversary):** HCM's balance for a cell can increase between the optimistic decrement and the verify GET.

---

## Decision

### 1. Verify-after-success is mandatory

Every `POST /api/hcm/balance` call is followed immediately by `GET /api/hcm/balance` for the same cell, regardless of the POST status code. The POST response is discarded; only the GET result is trusted.

**Rationale:** The silent-wrong invariant (`a 200 can be wrong`) means any logic based solely on the POST response is unsound.

### 2. Silent-wrong detection via version comparison

After the verify GET, the hook checks:

```
if verified.version <= snapshot.version → write was not applied → throw → rollback
```

`snapshot.version` is captured in `onMutate` before the optimistic decrement is applied. If the verify returns the same (or older) version, HCM did not commit our write.

**Limitation:** If an external mutation (anniversary) races with a silent-wrong write, both the write response and the verify read may show a newer version (due to the anniversary) even though our write was not applied. This edge case cannot be detected client-side without HCM providing per-write acknowledgement. It is documented here and accepted as out of scope.

**Correct handling of the anniversary case:** If the anniversary commits _before_ the write POST is processed, HCM applies our write to the post-anniversary base (higher version, higher balance). The verify then returns `version > snapshot.version`, correctly identifying the write as applied, with the composed balance.

### 3. Optimistic update with rollback on any failure

```
onMutate  → snapshot = cache.get(cell)
           → cache.set(cell, { ...snapshot, available: snapshot.available − days })
           → lock(cell)           // protects against corpus clobber

mutationFn → POST write → GET verify → check version → return verified

onSuccess → cache.set(cell, verified)
onError   → cache.set(cell, snapshot)  // rollback
onSettled → unlock(cell); invalidate(cell)
```

The `lock` / `unlock` is stored under the sentinel query key `["__pending-cell-writes__"]` so both `useSubmitRequest` and `useCorpus` share it through the same QueryClient.

### 4. Version-gated corpus propagation

When a corpus refresh arrives, each cell is applied to the per-cell cache only when:

- `incoming.version > cached.version` (newer data only), **and**
- the cell is not currently locked by an in-flight write.

This means a stale corpus response can never clobber a fresher per-cell read or an optimistic delta.

### 5. Write queue for same-cell concurrency

Multiple `submit()` calls for the same `(employeeId, locationId)` are chained via a per-cell Promise queue stored in a `useRef`. The second write starts after the first write's `mutateAsync` has fully settled (including `onSettled`). At that point the snapshot is re-read from the cache, which now holds the confirmed value from the first write.

**Result:** two writes of 3 and 2 days against a balance of 10 always produce a final balance of 5, never 7 or 8.

### 6. Corpus refetch cadence

The corpus (`GET /api/hcm/balances`) is called once on cold session start (`staleTime: 5 min`). Individual cells use `staleTime: 30 s`. The corpus is expensive (`x-hcm-cost: expensive`) and must not be called on window focus or per-navigation. Any cell that becomes stale (age > 30 s, or version gap ≥ 2 detected during corpus reconciliation) triggers a cheap per-cell GET for that cell only.

---

## Alternatives Considered

| Alternative                                           | Rejected because                                                                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Trust the POST response body, skip verify GET         | Violates "a 200 can be wrong" invariant (TC-7, DL-6).                                                                                  |
| Compare balances instead of versions for silent-wrong | Balance comparison breaks when an anniversary and a write compose — the expected balance no longer equals `snapshot.available − days`. |
| Invalidate immediately on error (skip rollback)       | User would see a flash of stale data before the background refetch completes; violates instant-feedback requirement.                   |
| Zustand store for pending-write tracking              | Adds a second state system; the sentinel QueryClient key achieves the same with zero extra dependencies.                               |
| Unlimited optimistic concurrency (no write queue)     | Risk of double-spend: two writes both read snapshot version 1, both apply −3, both see the same decrement, balance ends up wrong.      |

---

## Consequences

- Every successful employee submit triggers at least two HCM calls (POST + GET). This is necessary and acceptable.
- The `["__pending-cell-writes__"]` sentinel key pollutes the QueryClient cache with non-query data. An alternative is a React context ref; the QueryClient approach was chosen to avoid threading a separate context through the component tree.
- Idempotent retries (`same clientRequestId`) correctly produce no double-decrement but may surface `isRolledBack = true` rather than `isConfirmed = true` because the verify version equals the snapshot version (HCM does not bump the version for idempotent requests). The balance invariant is preserved; the UX state is a known limitation.
