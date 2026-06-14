# Technical Requirements Document — ExampleHR Time Off

> Living document. Each module appends or updates the relevant section in the same PR that changes behavior. The section headings are the rubric — never delete them.

---

## Executive Summary

ExampleHR Time Off is a dual-persona frontend — **employee** and **manager** — for requesting and approving time off. The defining technical constraint is that balances live in an external HCM system (Workday/SAP-style), not in this application. The UI's only job is to _display_ that data honestly and _mutate_ it safely.

"Safely" turns out to be surprisingly non-trivial: the HCM can return HTTP 200 for a write it never applied, balances can change mid-session from anniversary bonuses or year-start refreshes, and the manager must approve against the balance that is live _at the moment of the click_, not from when the request was filed. A naive optimistic-UI implementation would show "Approved" to the employee — and then HCM would later say the balance was insufficient.

**The architecture resolves this with two rules:**

1. **Employee path is optimistic, but with mandatory verification.** Every write is confirmed by a subsequent authoritative per-cell read. If the read contradicts the write (unchanged version = silent-wrong, 409 = rejected), the UI rolls back to a named `rolled_back` state and surfaces a recoverable banner. "Confirmed" is never shown until the read passes.

2. **Manager path is pessimistic at click time.** Before any write fires, `useApproveRequest.mutationFn` calls `getBalance()` directly. If the live balance is insufficient, the approval is blocked. If the write returns 200 but the verify-GET shows no version advance, the UI rolls back. The employee is never shown "approved" for a request the HCM rejected.

**State management** is TanStack Query v5 throughout. Its per-key cache, `onMutate`/`onError`/`onSuccess` lifecycle, and stale-while-revalidate semantics map directly to the challenge set. A pending-write lock prevents the background corpus reconciler from overwriting an in-flight optimistic delta.

**Testing** is layered: unit tests on the reconciliation logic (fastest feedback), component tests on each view (catches hook-to-DOM wiring bugs), integration tests on the full cross-persona lifecycle (proves the data layer bridges employee submit → manager approve correctly), named regression guards (make broken invariants immediately actionable in CI), and Storybook interaction tests in a real Chromium browser (catches timing and rendering bugs jsdom cannot).

All seven modules are complete. The app runs locally with `npm install && npm run dev`. All 68 unit+integration tests and 19 Storybook interaction tests pass. Lint and typecheck are clean.

---

## 1. Challenges

### 1.1 External mutation

HCM balances change independently of an open browser session (work-anniversary bonuses, start-of-year refresh). The UI must reconcile silently when the user is idle, and non-destructively when the user has in-progress input or an in-flight optimistic write.

### 1.2 Authoritative per-cell read

`GET /api/hcm/balance` is cheap and always authoritative for a single `(employeeId, locationId)` pair. Every optimistic write must be verified against this endpoint before being presented as confirmed.

### 1.3 Expensive batch corpus

`GET /api/hcm/balances` returns all rows for all employees and locations. It carries `x-hcm-cost: expensive`. It must not be called on every focus event or navigation — only on cold hydration and scheduled reconciliation.

### 1.4 Untrustworthy success

HCM can return HTTP 200 for a write that it did not actually apply (the "silent-wrong" failure mode). The client must verify the authoritative cell after every write. A confirmed status must never be shown before the verification round-trip completes.

### 1.5 Two personas

- **Employee** — needs accurate current balance and instant feedback. Must never be shown an "approved" status that HCM later contradicts.
- **Manager** — must approve against the balance that is live _at the moment of the click_, not the balance cached when the request was filed.

---

## 2. Chosen Solution

### 2.1 State management

**TanStack Query v5** for all server state. Chosen because:

- Built-in stale-while-revalidate, cache invalidation, and optimistic update primitives map directly to the challenge set.
- `queryKey` hierarchy (`["balance", employeeId, locationId]`) makes per-cell invalidation surgical.
- `gcTime` / `staleTime` are tuneable without custom code.

Lightweight **React Context** is used only for UI-only ephemeral state (e.g., modal open/closed, form draft). No Zustand in Module 0 — decision deferred until a cross-component client state need emerges.

Default QueryClient settings (see `lib/state/queryClient.ts`):
| Option | Value | Reason |
|---|---|---|
| `staleTime` | 30 s | Avoids hammering HCM on every focus; per-cell mutation resets this for the affected cell. |
| `gcTime` | 5 min | Keeps the corpus in memory long enough to avoid redundant fetches across navigations. |
| `retry` | 1 | Two failures almost always mean a real HCM error; more retries only delay showing the user the contradiction. |
| `refetchOnWindowFocus` | false | Background reconciliation is scheduled explicitly, not triggered by window focus. |

### 2.2 Mock HCM

`app/api/hcm/*` are Next.js route handlers backed by `mocks/hcmStore.ts` — an in-memory `Map` with a deterministic `seedStore(entries, flags?)` entry point. MSW handlers in `mocks/handlers.ts` mirror the same logic identically so Storybook stories and Vitest unit tests see the same behaviour without spinning up a real server.

See [`docs/hcm-contract.md`](docs/hcm-contract.md) for the full endpoint spec.

**Endpoints (all exist as route handler + MSW handler):**

| Method | Path                         | Purpose                                      | Cost header |
| ------ | ---------------------------- | -------------------------------------------- | ----------- |
| `GET`  | `/api/hcm/balance`           | Per-cell authoritative read                  | `cheap`     |
| `POST` | `/api/hcm/balance`           | Per-cell write (decrement by `days`)         | `cheap`     |
| `GET`  | `/api/hcm/balances`          | Batch corpus (all employees × all locations) | `expensive` |
| `POST` | `/api/hcm/admin/anniversary` | Test-harness external-mutation trigger       | —           |

**Simulated behaviors and why each exists:**

| Behavior             | Flag / mechanism                                      | Challenge it guards                                             |
| -------------------- | ----------------------------------------------------- | --------------------------------------------------------------- |
| Silent-wrong success | `silentWrong: true`                                   | 200 can be wrong — forces callers to verify via GET             |
| Divergent write      | `divergentDelta: N`                                   | Silent-wrong variant where HCM writes a different amount        |
| Version conflict     | `versionConflict: true` or `expectedVersion` mismatch | Optimistic concurrency — callers must handle stale reads        |
| Insufficient balance | Automatic when `available − days < 0`                 | Normal rejection with current balance in response               |
| Invalid dimension    | Cell not in seed → 422                                | Prevents calls against phantom rows                             |
| Latency / slowness   | `latency: true, latencyMs: N`                         | Surfaces race conditions; controllable via `vi.useFakeTimers()` |
| Silent timeout       | `silentTimeout: true`                                 | Never-responding HCM; controlled with fake timers               |
| Idempotency          | `clientRequestId` dedup set                           | Prevents double-decrement on retry                              |
| External mutation    | `triggerAnniversary()` / `POST /admin/anniversary`    | Anniversary bonus arrives mid-session                           |

**Seed fixture (`mocks/seed.ts`):**

- `FULL_SEED` — 3 employees × 2–3 locations each (7 rows); emp-3 demonstrates the multi-row-per-employee case.
- `FailureFlags` — pre-built flag objects so tests don't inline magic literals.
- `resetToFullSeed(flags?)` — convenience `beforeEach` reset.

**Determinism guarantee:** `seedStore` assigns versions sequentially from 1. The `asOf` field uses `new Date().toISOString()` (which respects `vi.useFakeTimers()`), so staleness tests can control the clock. Corpus equality checks normalise without `asOf` (see TC-11).

### 2.3 Folder structure rationale

```
app/api/hcm/     Next.js route handlers (thin adapters over hcmStore)
lib/hcm/         Typed fetch client + error normalization
lib/state/       QueryClient factory, query keys, hooks, reconciliation logic
lib/types/       Domain model — single source of truth for all types
features/        Persona-specific views; nothing shared between employee/manager lives here
components/      Shared UI primitives
mocks/           MSW handlers + hcmStore (shared between route handlers and MSW)
stories/         Storybook stories
test/            Cross-cutting test setup and integration tests
```

---

## 3. Alternatives Considered

### 3.1 Optimistic vs. pessimistic for the employee path

The employee submit could be made **pessimistic** — wait for HCM before showing any state change. We rejected this because the dominant case is success (~99% of submissions in a healthy system), and showing a loading spinner for every submit is a poor UX trade-off. The risk of optimism is that the UI shows a false state; we mitigate this with the mandatory verify-GET: the UI is optimistic in _feel_ but pessimistic in _confirmation_. "Confirmed" is never shown without an authoritative read.

The alternative of skipping the verify-GET entirely (trust the 200 response) was rejected outright: the `CLAUDE.md` invariant "A 200 success can be wrong" is non-negotiable, and we have a tested failure mode (`silentWrong`) to prove this matters.

### 3.2 Optimistic vs. pessimistic for the manager path

The manager approve could be **optimistic** — apply the balance decrement immediately on click and roll back if HCM rejects. We rejected this because the manager's decision is consequential: if they see "Approved" and then the UI rolls back to "Rolled back," they have already communicated a decision to the employee. The pessimistic approach (block until HCM confirms, never show "Approved" until the write and verify both pass) eliminates the false-approved scenario at the cost of a slightly longer click-to-confirmation delay. Given the stakes (employee plans leave, books travel), the extra latency is worth it.

### 3.3 Library choices

**SWR vs. TanStack Query v5.** SWR's optimistic mutation API requires manually tracking the previous value for rollback and does not provide lifecycle hooks (`onMutate`/`onError`/`onSuccess`) with the same granularity. Per-key query invalidation in SWR is less surgical. TanStack Query's design maps directly to the verify-then-confirm pattern and the per-cell key hierarchy `["balance", employeeId, locationId]`.

**Zustand for all state.** Feasible, but would require reimplementing cache deduplication, stale-while-revalidate, and background refetch scheduling. TanStack Query provides all of these with tested, documented semantics. Zustand is kept in reserve for cross-component ephemeral state that Query is a poor fit for (none emerged through Module 7).

**Redux Toolkit Query.** Roughly equivalent in power to TanStack Query for this use-case, but carries higher boilerplate (slices, reducers, action creators) and a heavier bundle. No advantage for a project this size.

### 3.4 Hydration cadence (batch corpus vs. per-cell)

**Per-cell only (no corpus).** Each `EmployeeBalanceCell` could fire its own GET on mount. This works but causes N parallel fetches for an employee with N locations. The corpus GET amortizes this into one (expensive) call at cold load, then per-cell for freshness. The `x-hcm-cost: expensive` header on the corpus response is the signal to call it sparingly.

**Corpus only (no per-cell).** Simplest possible model — one fetch, no per-cell reads. Fails the "A 200 success can be wrong" invariant: we need per-cell reads to verify writes, and we cannot use the corpus for this (it may be stale by the time the verify-GET fires after a write).

**Chosen: corpus on cold load + per-cell for write verification + per-cell for manager opening revalidation.** This balances cost with freshness guarantees. Periodic corpus reconciliation (cadence: on mount with `staleTime: 5 min`) keeps cells consistent without per-cell polling.

### 3.5 Reconciliation strategy (version-gated vs. timestamp-gated)

We use the `version` field (monotonically increasing integer from HCM) as the conflict-resolution gate, not `asOf` (server timestamp). Timestamps have clock-skew risk in distributed systems; version monotonicity is guaranteed by HCM's write path. A corpus response with `version ≤ cached.version` is silently discarded; one with `version > cached.version` replaces the cache value (but pending optimistic deltas are re-applied on top). This is documented in `docs/decisions/001-reconciliation.md`.

---

## 4. Optimistic vs. Pessimistic Reasoning

**Employee request submission** — optimistic. The balance is decremented in the UI immediately on submit. The mutation is then verified via a per-cell authoritative read. If the read contradicts the optimistic state (wrong balance, different version), the UI rolls back to `rolled_back` status and surfaces a recoverable banner. The user is **never** shown "approved" before the verification completes.

**Manager approval** — pessimistic. The manager clicks "Approve" → the UI fires an authoritative per-cell read for the relevant `(employeeId, locationId)` _before_ calling the write endpoint. If the live balance is insufficient, the approval is blocked with a clear message. This prevents the "approved-then-denied" scenario for the employee.

---

## 5. Cache Invalidation Strategy

1. **Per-cell invalidation** — after any successful write (employee submit, manager approve/deny), invalidate `["balance", employeeId, locationId]`. This triggers a background re-fetch from `GET /api/hcm/balance`.
2. **Corpus reconciliation** — on cold load, fetch the corpus (`["balance-corpus"]`) to hydrate all cells. Also scheduled every N minutes (cadence TBD in Module 2, justified there). On each corpus response, update individual `["balance", ...]` cache entries without evicting pending optimistic deltas.
3. **Version-gated update** — when applying a corpus refresh to a cell that has a pending optimistic delta, check `version`: if the incoming corpus version is ≤ the locally committed version, discard the corpus value; otherwise apply it and re-apply the pending delta on top.

---

## 6. Background Refresh vs. In-Flight User Action

### Reconciliation algorithm (sequence diagram)

```
  Client            TanStack Q            HCM          Corpus timer
    │                   │                  │                │
    │── submit ─────────▶                  │                │
    │              onMutate:               │                │
    │              snapshot ← cache.get   │                │
    │              cache.set optimistic   │                │
    │              lock(cell)             │                │
    │                   │── POST ─────────▶│               │
    │                   │                  │                │
    │             ┌──── corpus refresh ────────────────────▶│
    │             │     │                  │                │
    │             └── useCorpus checks lock: cell locked    │
    │                   │   → skip; update unlocked cells   │
    │                   │                  │                │
    │                   │◀── 200 ──────────│               │
    │                   │── GET (verify) ──▶│               │
    │                   │◀── 200 ──────────│               │
    │              onSuccess:              │                │
    │              version check passes    │                │
    │              cache.set verified      │                │
    │              onSettled: unlock(cell) │                │
    │              invalidate (background) │                │
    │◀── isConfirmed ───│                  │                │
```

### Rules in prose

1. **Background corpus must not clobber pending optimistic delta.** `useSubmitRequest.onMutate` locks the cell (`addPendingWrite`). `useCorpus`'s propagation effect skips locked cells. `onSettled` unlocks after the write fully settles.

2. **Version-gated corpus update.** For unlocked cells, the corpus reconciler only updates the cache if `incoming.version > cached.version`. A stale corpus response therefore cannot roll back a fresher per-cell read.

3. **Verify-after-success is mandatory.** Even on HTTP 200, the client must verify via authoritative GET. Only `verified.version > snapshot.version` confirms the write was applied.

4. **Anniversary composition.** If HCM applies an anniversary between our optimistic decrement and the verify GET, the verify returns the composed balance (`initial + bonus − days`). Since `verified.version > snapshot.version`, the hook correctly treats this as confirmed (not silent-wrong).

5. **Form draft is isolated from cache.** Draft state lives in React component state. Cache invalidations cannot clear a half-filled form. The form reads the cache only on mount.

### Staleness thresholds

| Condition                               | Threshold               | Action                                              |
| --------------------------------------- | ----------------------- | --------------------------------------------------- |
| `Date.now() − cell.asOf > 30 s`         | `STALE_THRESHOLD_MS`    | Mark cell stale; trigger per-cell GET on next mount |
| `incoming.version − cached.version ≥ 2` | `VERSION_GAP_THRESHOLD` | Flag `isStale = true` in `reconcileCell` result     |
| Corpus age > 5 min                      | `CORPUS_STALE_MS`       | Re-fetch corpus on next component mount             |

---

## 7. Component Tree → Concerns Mapping

### Employee view (Module 3)

```
<EmployeeView employeeId>
  │  Hook: useCorpus()
  │  State: selectedLocation (useState — never in QueryClient)
  │  Derives: locationIds[] filtered from corpus.cells by employeeId
  │
  ├── <EmployeeBalanceList locationIds selectedLocation onSelectLocation>
  │    │  Pure layout — no data hooks of its own
  │    │
  │    └── <LocationBalanceRow> × N   (one per locationId)
  │         │  Hook: useBalance(employeeId, locationId)
  │         │        → reads ["balance", empId, locId] from TanStack Query cache
  │         │        → isStale computed from cell.asOf at render time
  │         │
  │         └── <EmployeeBalanceCell cell isStale selected onSelect>
  │              Pure presentation: available days, stale ⚠ badge, asOf timestamp
  │              aria-pressed tracks selection state
  │
  └── <RequestForm employeeId locationId>   (rendered only when selectedLocation ≠ null)
       │  Hook: useBalance(employeeId, locationId)
       │        → reads balance for max-days validation and mid-session change detection
       │  Hook: useSubmitRequest()
       │        → submit(), isPending, isConfirmed, isRolledBack, error, data
       │  State: daysInput (useState — isolated from cache; survives invalidateQueries)
       │  State: validationError (useState)
       │  State: balanceNotice (useState — set when balance.available changes mid-input)
       │  Ref:   prevBalanceRef — tracks last seen balance.available for change detection
       │  Ref:   daysInputRef — keeps daysInput readable in balance-change effect
       │         without adding it as an effect dependency
       │
       ├── <BalanceUpdatedNotice>    (conditional — shown when balanceNotice ≠ null)
       │    Pure presentation: delta string, dismiss button
       │    role="status" aria-live="polite"
       │
       └── <RequestStatusBanner isPending isConfirmed isRolledBack error onRetry onDismiss>
            Pure presentation: switches on status to show one of:
              "Submitting…"    (role="status")
              "Request confirmed. Remaining: N days."  (role="status")
              Error + Retry + Dismiss  (role="alert" aria-live="assertive")
```

### Key data-flow rules enforced by this tree

| Rule                                                       | Enforced where                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| Form draft never lost on cache invalidation                | `daysInput` lives in `useState`, not QueryClient                        |
| Balance-updated notice only when user has typed            | `daysInputRef.current !== ""` guard in effect                           |
| Optimistic decrement instant on submit                     | `useSubmitRequest.onMutate` sets cache before mutation fires            |
| No false "confirmed" before verify-GET                     | `isConfirmed` only true after `onSuccess` stores verified cell          |
| Mid-session corpus update cannot overwrite in-flight write | Pending-write lock in QueryClient; `useCorpus` skips locked cells       |
| Stale indicator computed at render time                    | `isCellStale(cell.asOf)` in `useBalance` — no timer subscription needed |

### Manager view (Module 4)

```
<ManagerView>
  │  Hook: useRequests()  [staleTime: 0 — always fetches fresh on mount]
  │  State: selectedRequest: TimeOffRequest | null  (useState — full object, not just ID)
  │         Storing the full object prevents RequestDetail from unmounting when
  │         the pending list refreshes after approve/deny removes the decided item.
  │
  ├── <PendingRequestList requests selectedId onSelect>   (when selectedRequest === null)
  │    Pure layout — no data hooks.
  │    One <button> per request; click sets selectedRequest in ManagerView.
  │    data-testid: pending-request-list, request-item-{id}, days-{id}
  │
  └── <RequestDetail request onBack>   (when selectedRequest !== null)
       │  Hook: useQuery(balanceQueryKey, staleTime: 0)
       │        — fresh per-cell GET fires on every mount (the "opening revalidation").
       │  Hook: useApproveRequest()
       │        → approve(), isApproving, isApproved, isRolledBack, isBlocked,
       │           blockedAvailable, error, reset
       │  Hook: useDenyRequest()
       │        → deny(), isDenying, isDenied, error, reset
       │
       ├── <balance-context>     live-balance, balance-revalidating, balance-insufficient-warning
       │    Shows live balance once the opening revalidation resolves.
       │    Shows warning + disables Approve if balance < request.days at open time.
       │
       ├── <ApprovalStatusBanner>  (conditional — one of four states)
       │    banner-approved   — role="status" aria-live="polite"
       │    banner-denied     — role="status" aria-live="polite"
       │    banner-blocked    — role="alert"  (live balance insufficient at click time)
       │    banner-rolled-back — role="alert" + retry-button  (HCM error / silent-wrong)
       │
       └── <action-buttons>    (hidden when isDone = isApproved || isDenied)
            approve-button — disabled when isActing || openingBalanceInsufficient || isBlocked
            deny-button    — disabled when isActing
```

### Moment-of-approval guarantee

Manager approval is **pessimistic at click time**, not at open time:

```
Manager opens request       Manager clicks Approve
        │                            │
        ▼                            ▼
RequestDetail mounts    useApproveRequest.mutationFn:
useQuery fires GET ──▶  1. GET /api/hcm/balance  ← live revalidation at this instant
(opening revalidation)  2. if available < days → throw BlockedByBalanceError → banner-blocked
                        3. POST /api/hcm/balance  (write decrement, OCC via expectedVersion)
                        4. GET /api/hcm/balance  (verify — detect silent-wrong)
                        5. if verified.version ≤ live.version → throw HCMError → banner-rolled-back
                        6. POST /api/hcm/requests/:id/approve
                        7. onSuccess: cache.set(verified); invalidate requests list
```

Two revalidations happen: one on open (to give the manager a current view of the balance) and one at click time (step 1 above, the authoritative guard). The click-time read is always live (`staleTime` of the cached balance cell is ignored inside `mutationFn`; we always call `getBalance` directly).

### Key data-flow rules for the manager tree

| Rule                                           | Enforced where                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Live balance read at click, not at open        | `mutationFn` calls `getBalance` directly before every write                                   |
| No false approval on silent-wrong 200          | `verified.version <= liveBalance.version` → rollback                                          |
| No approval if balance insufficient at click   | `BlockedByBalanceError` thrown before write fires                                             |
| RequestDetail stays mounted after approve/deny | `ManagerView` stores `TimeOffRequest` object in `useState`, not derived from the pending list |
| Opening revalidation fires every time          | `useQuery(staleTime: 0)` in `RequestDetail`                                                   |
| Optimistic decrement on approve                | `onMutate` decrements cache; `onError` restores snapshot                                      |
| Write queue lock prevents concurrent writes    | `addPendingWrite` / `removePendingWrite` from Module 2 pending module                         |

---

## 8. Test Strategy

### 8.1 Layering and what each layer guards

| Layer                 | Files                                                                 | Tool                            | What it guards                                                                                                                                         | Why this layer exists                                                                                                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Unit**              | `test/hcm.test.ts`, `test/types.test.ts`                              | Vitest                          | HCM client error normalization; hcmStore idempotency, version-conflict, silent-wrong mechanics; reconciliation pure functions; branded-type invariants | These are the lowest-cost, fastest-feedback tests. Reconciliation (`reconcileCell`, `isCellStale`, `hasVersionGap`) is the riskiest code — a bug here silently corrupts every write. Pure-function unit tests run in <50 ms and catch logic errors before anything else. |
| **Component**         | `test/employee-view.test.tsx`, `test/manager-view.test.tsx`           | Vitest + RTL + MSW              | Per-view rendering for every named UI state; correct wiring of hooks to DOM; data-testid contracts that Storybook play functions depend on             | RTL renders the real component tree with a real QueryClient and real MSW handlers. This catches "the hook is correct but the view ignores its output" bugs that unit tests can't see. One test per named invariant (EV-1–EV-10, MV-1–MV-9).                              |
| **Interaction**       | `stories/EmployeeView.stories.tsx`, `stories/ManagerView.stories.tsx` | Storybook `play()` + Playwright | Full user-gesture flows (click, type, wait-for-element) in a real browser; every story self-contained with its own MSW seed                            | RTL doesn't run in a real browser and can't test visual feedback timing. Storybook play functions drive the browser the way a real user would: type into the form, click Approve, assert the banner. 19 interaction tests across 18 states.                              |
| **Integration**       | `test/data-layer.test.tsx`, `test/lifecycle.test.tsx`                 | Vitest + RTL + MSW              | Full request lifecycle across both personas on a shared QueryClient; cross-hook state propagation; all 8 CLAUDE.md invariants end-to-end               | Component tests render one view at a time. Integration tests drive `useSubmitRequest` then `useApproveRequest` on the same QueryClient, proving that the data layer correctly bridges the employee-to-manager handoff without a seam.                                    |
| **Regression guards** | `test/regression-guard.test.tsx`                                      | Vitest + RTL + MSW              | Six named code paths that are high-value regression targets, each with a documented comment stating which exact lines, if removed, break the test      | Named regression guards make a failing CI run immediately actionable: the test name tells you which invariant is broken and which file to look at. They also serve as executable documentation of the "never remove this" invariants.                                    |

### 8.2 Why this split (the choice defended)

**Why not just integration tests?** Integration tests are slower (they run the full fetch/mutation cycle) and harder to diagnose. When a unit test for `reconcileCell` fails, you know exactly which function is broken. When an integration test fails, the failure could be in the hook, the view, the MSW handler, or the QueryClient config. The unit layer provides a fast inner-feedback loop that narrows the search space before the heavier layers run.

**Why not just unit tests?** Unit tests on hooks mock their dependencies (the fetch client, the QueryClient). They cannot catch the "hook is correct but the view doesn't read the right field" bug, and they cannot catch "the optimistic update fires but the reconciler re-overwrites it" races that only emerge when the full stack is running together. The component and integration layers run against the real hooks and real MSW, so they catch wiring bugs.

**Why Storybook interaction tests in addition to RTL?** RTL's `userEvent` runs in jsdom, which does not exercise browser rendering, CSS, or real event timing. The Storybook play functions run in a real Chromium process via Playwright. This matters for the `banner-pending` / `banner-confirmed` timing assertions, which depend on React's concurrent rendering and the actual DOM update order.

**Why regression guards as a separate file?** The regression guards are deliberately named and documented so a PR author who sees "REGREG-4 failed" immediately knows which invariant was regressed and which file to fix. Without the separate file, a developer breaking the silent-wrong guard would see "MV-7 failed" and have to trace backwards to understand what they broke. The regression guard file makes the intent explicit.

### 8.3 Coverage thresholds

Coverage is enforced on the riskiest code only. Global coverage of `features/**` or `stories/**` would be noisily low (views have many branches that only matter in the browser). Scoping to `lib/state/**` keeps the threshold meaningful:

```
lib/state/**: lines ≥ 80 %, functions ≥ 80 %
```

Run locally: `npm run test:coverage`. CI enforces this in the `test` job — the job fails if the threshold drops.

Coverage reports are emitted to `coverage/` (text summary to stdout, LCOV for tools, JSON summary for scripting, HTML for browsing). The HTML report is uploaded as a CI artifact on every run.

### 8.4 Regression-guard demonstration

To verify the guards catch a real regression:

```bash
# 1. Disable the rollback in useSubmitRequest.ts (comment out onError body)
# 2. Run tests
npm test
# Expected failures: REGREG-1, REGREG-2, DL-4, DL-5, DL-6, DL-12, LC-3
# Message: "Expected 10, Received 7" — cache stuck at optimistic value
# 3. Revert useSubmitRequest.ts
npm test
# All 68 tests pass
```

Every invariant from `CLAUDE.md` maps to at least one named test. The invariant ↔ test mapping is maintained in `test/regression-guard.test.tsx` (inline comments) and the test names in each file.

---

## 9. Module Changelog

| Module | Date       | Changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | 2026-06-14 | Repo scaffold, domain types, QueryClient config, mock HCM store, MSW wiring, Storybook, test setup, TRD skeleton                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 1      | 2026-06-14 | Full mock HCM harness: all 4 endpoints, 6 failure modes, idempotency, deterministic seeding, 16 harness tests, docs/hcm-contract.md                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2      | 2026-06-14 | Data & state layer: `useBalance`, `useCorpus` (corpus-to-cell propagation), `useSubmitRequest` (optimistic write + verify + rollback + write queue), `reconcileCell`, `isCellStale`, `hasVersionGap`, pending-write tracking; 12 integration tests; ADR 001; TRD §6 reconciliation algorithm update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 3      | 2026-06-14 | Employee view: `EmployeeView`, `EmployeeBalanceList`, `EmployeeBalanceCell`, `RequestForm`, `RequestStatusBanner`, `BalanceUpdatedNotice`; 9 Storybook stories; 10 component tests (EV-1–EV-10); TRD §7 component-tree mapping; README state-driving guide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 4      | 2026-06-14 | Manager view: `ManagerView`, `PendingRequestList`, `RequestDetail`, `ApprovalStatusBanner`; `useRequests`, `useApproveRequest` (pessimistic approve with moment-of-approval revalidation, OCC, silent-wrong detection, rollback), `useDenyRequest`; mock HCM request endpoints (`GET /api/hcm/requests`, `POST /api/hcm/requests/:id/approve`, `POST /api/hcm/requests/:id/deny`); `mocks/requestsStore.ts`; 9 Storybook stories; 9 component tests (MV-1–MV-9); TRD §7 manager tree + moment-of-approval guarantee                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5      | 2026-06-14 | Storybook coverage: 9 Employee stories + 9 Manager stories covering every meaningful UI state, each self-contained with inline MSW seed/failure-mode. Fixed `.storybook/main.ts` to inject `@vitejs/plugin-react` via `viteFinal` (without it esbuild's classic JSX transform emits `React.createElement()` with `React` undefined). Fixed `preview.tsx` to register all default HCM handlers globally (`parameters.msw.handlers`). Fixed 4 override stories (`OptimisticPending`, `RolledBack`, `BalanceRevalidating`, `HCMRejectedOnApprove`) to spread `...handlers` so story-level handler arrays include fallback endpoints (Storybook replaces, not merges, `parameters.msw.handlers`). Added `docs/storybook-state-matrix.md` (18-state table: story → mock config → what to observe + interaction-test table). Added manager state-driving guide to `README.md`. 19/19 Storybook interaction tests pass (`npm run test-storybook`); 58/58 unit tests unchanged. |
| 6      | 2026-06-14 | Test suite consolidation and CI: `test/lifecycle.test.tsx` (LC-1–LC-4: full employee-submit → manager-approve lifecycle, with mid-flow anniversary variant, and silent-wrong on both employee and manager paths); `test/regression-guard.test.tsx` (REGREG-1–REGREG-6: six named guards with inline documentation of the exact code paths they protect, plus regression-demonstration procedure); `.github/workflows/ci.yml` (3-job CI: lint+typecheck, test+coverage, Storybook-build+interaction-tests); `vitest.config.ts` updated to emit `json-summary` and `html` coverage reports in addition to `lcov`; `.prettierignore` updated to exclude `.claude/`; TRD §8 rewritten with full layering rationale, split defense, coverage-threshold policy, and regression-guard demonstration steps; README coverage section added. Total: 68/68 unit+integration tests, 19/19 Storybook interaction tests, lint and typecheck clean.                                    |
| 7      | 2026-06-14 | TRD finalization and app routing: `instrumentation.ts` (seeds HCM + request stores on Next.js server start); `app/employee/page.tsx` (persona selector + `EmployeeView`); `app/manager/page.tsx` (`ManagerView`); `app/page.tsx` (navigation home); `app/api/hcm/dev/reset/route.ts` (POST to re-seed during demo); `package.json` `storybook:preview` script; TRD exec summary, §3 expanded to full prose (5 alternatives with trade-offs), §10 Known Limitations added; README quickstart section updated with persona routes.                                                                                                                                                                                                                                                                                                                                                                                                                                        |

---

## 10. Known Limitations and What I'd Do Next

### 10.1 In-memory HCM store

`mocks/hcmStore.ts` is a module-level `Map`. It is seeded once on server start (`instrumentation.ts`) and reset by `POST /api/hcm/dev/reset`. It does not survive a server restart; any requests submitted in one dev session are lost on the next `npm run dev`. A production system would back this with a persistent database (see §10.6).

### 10.2 No authentication or authorization

Any client can call `/api/hcm/balance?employeeId=emp-1&locationId=loc-us` or POST to any manager endpoint. In production, route handlers must verify the caller's JWT, check that the employee matches the token subject (for employee paths), and verify the manager role (for approval paths). NextAuth.js with a role claim is the most natural fit for Next.js App Router.

### 10.3 No real-time balance push

Balance updates (anniversary bonuses, year-start refreshes) are only visible after the next corpus fetch or per-cell re-read. In the dev demo, the "balance updated" notice appears only when the user triggers a refetch via the anniversary endpoint and then invalidates the cache manually. A production system would deliver balance-change events via WebSocket or Server-Sent Events so the UI reacts within seconds without polling.

### 10.4 Single-process only

The in-memory `hcmStore` and `requestsStore` singletons are correct only when a single Node.js process handles all requests. Deploy two instances and they diverge immediately. In production, the store must be backed by a shared persistent layer (Redis for ephemeral state, PostgreSQL for durable request records). The Next.js `instrumentation.ts` seeding would be replaced by a DB migration.

### 10.5 Background corpus polling is on-mount, not truly periodic

`useCorpus` uses `staleTime: 5 min`. This means a component that stays mounted without re-mounting will not re-fetch the corpus for 5 minutes, and any external balance changes during that window are invisible until the next mount or explicit invalidation. A production implementation would couple this with a `setInterval`-based scheduled invalidation (or WebSocket push per §10.3).

### 10.6 What I'd do next (priority order)

1. **Connect to a real HCM API.** Replace `mocks/hcmStore.ts` route handlers with a typed `HCMClient` that authenticates via OAuth2 against Workday or SAP. The verify-after-write and silent-wrong detection logic in `lib/state/` stays unchanged — it's HCM-agnostic.

2. **Add authentication.** NextAuth.js with `CredentialsProvider` for dev, company SSO (SAML/OIDC) for production. Middleware to protect `/employee`, `/manager`, and all `/api/hcm/` routes. Role stored in the JWT; route handlers verify before mutating.

3. **Persistent request store.** Prisma + PostgreSQL. Replace `mocks/requestsStore.ts` with a Prisma client. `TimeOffRequest` becomes a proper DB model with indexed `employeeId`, `status`, `submittedAt`. `clientRequestId` maps to a unique constraint for idempotency.

4. **Real-time balance updates.** A Server-Sent Events endpoint (`GET /api/balance-stream`) that pushes `BalanceCell` deltas. `useCorpus` subscribes via `EventSource`; the reconciliation logic in `reconcileCell` already handles version-gated updates, so the SSE path just becomes another source of truth snapshots.

5. **E2E tests against the running Next.js app.** Playwright test suite in `e2e/` that spins up `next build && next start` and drives a real browser from scratch. This catches instrumentation-timing bugs and middleware auth that component tests and Storybook stories cannot.

6. **Chromatic for visual regression.** Wire the Storybook build to Chromatic in CI. Each PR gets a visual diff for all 18 stories. This catches CSS regressions that interaction tests (which assert on DOM, not pixels) miss.

7. **Observability.** Sentry for error capture, capturing `rolled_back` and `silent-wrong` events with context (employeeId, locationId, version gap) so the on-call team can see HCM failure rates without digging through logs.
