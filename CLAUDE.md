# CLAUDE.md

Standing context for the **ExampleHR Time-Off frontend**. Read this fully before any task. These are project invariants, not suggestions.

---

## What this project is

A Next.js frontend where employees request time off and managers approve/deny. The **HCM system (Workday/SAP-style) is the source of truth** for all balance data. ExampleHR does **not** own the numbers. The whole job is to make the UI feel instant and trustworthy while staying honest that a remote, independently-mutating system owns the truth.

Two personas:

- **Employee** — sees accurate per-location balances, gets instant feedback on submit, and must **never** be told "approved" and then later "actually, denied."
- **Manager** — approves against a balance that is valid **at the moment of approval**, not from when the request was filed.

---

## Non-negotiable invariants (do not violate these)

1. **HCM is truth.** The UI may show optimistic state, but it must always reconcile to the authoritative HCM value. Never present a value the UI invented as if it were confirmed.
2. **A `200 success` can be wrong.** HCM usually errors on invalid dimensions or insufficient balance, but not always. After any write, treat success as provisional until verified by an authoritative per-cell read.
3. **Late-arriving contradictions must be recoverable.** No state may get stuck on a false "approved"/"confirmed." If HCM later contradicts, the UI recovers gracefully and informs the user.
4. **External mutations happen mid-session.** Anniversary bonuses and start-of-year refreshes change balances while the app is open. Reconcile without surprising the user and **without destroying in-progress input**.
5. **Background refresh must not clobber an in-flight user action.** Composing an external balance change with a pending optimistic delta must lose neither.
6. **Manager decisions revalidate at approve time.** Re-read the authoritative per-cell balance at the moment of approval. If it changed (e.g. went insufficient), block/warn — never silently approve against stale data.
7. **Balances are per-employee, per-location.** One employee may have several rows. Never collapse them.
8. **Determinism in tests.** Mock HCM failure modes are seed/flag controlled. No test may depend on timing luck.

Every one of these invariants must have at least one test that fails if it regresses.

---

## Tech stack

- **Next.js (App Router) + TypeScript** (strict).
- **TanStack Query (React Query)** for server-state: caching, invalidation, optimistic mutations, stale-while-revalidate. Lightweight client state (Zustand/context) only where Query is a poor fit. Any deviation must be justified in an ADR.
- **MSW** for mocking HCM in both tests and Storybook.
- **Storybook** for every meaningful UI state, with interaction tests (`play`).
- **Vitest/Jest + React Testing Library** for unit/component tests.
- Mock HCM also exists as **Next.js route handlers** under `app/api/hcm/`.

---

## Commands

> Update these to match the actual scripts once Module 0 lands; keep this section accurate.

```bash
# install
npm install

# dev server
npm run dev

# unit + component + integration tests
npm test

# Storybook (dev)
npm run storybook

# Storybook build + interaction tests (CI)
npm run build-storybook
npm run test-storybook

# lint + type-check
npm run lint
npm run typecheck   # tsc --noEmit
```

Before declaring any task done: `lint`, `typecheck`, `test`, and `test-storybook` must all pass.

---

## Repo layout

```
app/                      # App Router routes
app/api/hcm/              # Mock HCM route handlers
lib/hcm/                  # Typed HCM client, error normalization
lib/state/                # Query keys, hooks, optimistic mutations, reconciliation logic
features/employee/        # Employee view + components
features/manager/         # Manager view + components
components/               # Shared UI
mocks/                    # MSW handlers + deterministic seed/fixtures
stories/                  # Storybook stories
test/                     # Cross-cutting test setup, integration tests
docs/                     # hcm-contract.md, storybook-state-matrix.md, decisions/ (ADRs)
TRD.md                    # Living technical requirement doc
README.md
```

---

## Domain model

- `BalanceCell { employeeId, locationId, available, asOf, version }` — `version` is monotonic; `asOf` drives staleness.
- `TimeOffRequest { id, employeeId, locationId, days, status, submittedAt, decidedAt? }`.
- `RequestStatus = 'draft' | 'pending' | 'approved' | 'denied' | 'rolled_back'` — model transitions as an explicit, exhaustively-typed state machine.

Query keys are **per cell**: `['balance', employeeId, locationId]`, plus a separate corpus query for hydration.

---

## Data-layer rules

- **Hydrate** initially from the batch corpus (expensive — call sparingly; it sends `x-hcm-cost: expensive`). Afterward prefer per-cell reads for freshness; schedule periodic/triggered corpus reconciliation (cadence justified in TRD).
- **Optimistic write flow:** apply decrement immediately → on resolve, **verify** via authoritative per-cell read → finalize only if verified → on rejection/timeout/silent-wrong, **roll back** to last known authoritative value and surface a recoverable state.
- **Reconciliation:** server `version` wins for the committed base; pending optimistic deltas are re-applied/re-validated on top. Never drop an unrelated pending mutation during a corpus refresh.
- **Staleness:** mark a cell stale on `asOf` threshold or `version` gap; clear on successful read.
- **Concurrency:** serialize writes to the same cell — no double-spend, no lost update.
- **Idempotency:** every write carries a `clientRequestId`; retries must not double-decrement.

---

## Mock HCM (test harness)

Endpoints: per-cell read `GET /api/hcm/balance`, per-cell write `POST /api/hcm/balance`, batch corpus `GET /api/hcm/balances`, anniversary trigger `POST /api/hcm/admin/anniversary`.

Toggleable, deterministic failure modes: insufficient-balance `409` (carries current balance), invalid-dimension `400/422`, **silent-wrong success** (`200` but no/divergent mutation), version-conflict `409`, latency, and silent-timeout. Document all of this in `docs/hcm-contract.md` and keep it current.

---

## Testing rules

- Layers and what each guards: **unit** (client + reconciliation logic), **component** (RTL views/states), **interaction** (Storybook `play`), **integration** (views + data layer + mock HCM end-to-end, including full request lifecycle).
- Every invariant above maps to a named test. The silent-wrong and mid-session-refresh paths must be tested in the data layer, both views, and Storybook.
- Use fake timers / controllable mock latency — never real sleeps.
- Enforce coverage thresholds on `lib/state/` (reconciliation is the riskiest code).

---

## Documentation rules

- `TRD.md` is living. Update the relevant section in the **same** task that changes behavior. It must cover: challenges, chosen solution, **alternatives considered**, optimistic-vs-pessimistic reasoning, cache-invalidation strategy, the background-refresh-vs-in-flight-action algorithm (with a diagram), component-tree-to-concerns mapping, and test strategy.
- Record non-obvious choices as ADRs in `docs/decisions/NNN-*.md` with alternatives + trade-offs.
- TSDoc on exported functions/hooks/components. Comments explain **why**, not what.
- Keep `README.md` runnable-from-clean-clone accurate.

---

## Definition of done (every task)

1. Code matches the invariants above.
2. New behavior has tests; all test layers + Storybook interaction tests pass.
3. `lint` and `typecheck` clean.
4. TRD/README/ADRs updated in the same change.
5. End your turn with: what changed (file list), tests added (shown passing), and anything deferred or assumed.

---

## Never do

- Never let the UI assert a confirmed value that hasn't been verified against HCM.
- Never leave a request stuck on a false "approved."
- Never let a background refresh wipe a half-filled form or an in-flight optimistic mutation.
- Never approve (manager) without a fresh authoritative balance read at decision time.
- Never write a flaky test that depends on wall-clock timing.
- Never collapse per-location rows into a single balance.
- Never make a silent architectural choice — justify it in an ADR/TRD.
