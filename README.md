# ExampleHR — Time Off Frontend

A Next.js (App Router) frontend where employees request time off and managers approve/deny. The HCM system (Workday/SAP-style) is the source of truth for all balance data.

## Prerequisites

- Node.js 20+
- npm 10+

## Getting started

```bash
# Install dependencies
npm install

# Run the dev server (http://localhost:3000)
npm run dev
```

Open the app:

| URL                              | What you see                                              |
| -------------------------------- | --------------------------------------------------------- |
| `http://localhost:3000`          | Home — links to both persona views                        |
| `http://localhost:3000/employee` | Employee view with persona selector (emp-1, emp-2, emp-3) |
| `http://localhost:3000/manager`  | Manager view — pending request list + approve/deny        |

To reset the in-memory HCM store to its default seed during a demo:

```bash
curl -X POST http://localhost:3000/api/hcm/dev/reset
```

Or click the **Reset store** button in the top-right corner of the employee view.

## Available commands

| Command                   | Description                                                                    |
| ------------------------- | ------------------------------------------------------------------------------ |
| `npm run dev`             | Start the Next.js dev server on :3000                                          |
| `npm run build`           | Production build                                                               |
| `npm test`                | Run all Vitest tests (unit + component + integration)                          |
| `npm run test:watch`      | Vitest in watch mode                                                           |
| `npm run test:coverage`   | Run tests with V8 coverage report                                              |
| `npm run storybook`       | Start Storybook dev server on :6006                                            |
| `npm run build-storybook` | Build static Storybook                                                         |
| `npm run test-storybook`  | Run Storybook interaction tests (requires a running Storybook or built static) |
| `npm run lint`            | ESLint + Prettier check                                                        |
| `npm run typecheck`       | TypeScript type-check (no emit)                                                |

## Architecture overview

- **Framework**: Next.js 15 App Router + TypeScript (strict)
- **Server state**: TanStack Query v5 — caching, invalidation, optimistic mutations
- **Mocking**: MSW v2 — handlers in `mocks/` shared between Vitest and Storybook
- **Testing**: Vitest + React Testing Library + Storybook interaction tests
- **Mock HCM**: Next.js route handlers under `app/api/hcm/` backed by `mocks/hcmStore.ts`

See [`TRD.md`](./TRD.md) for the full technical decisions and [`docs/decisions/`](./docs/decisions/) for ADRs.

## Folder structure

```
app/                    App Router routes and layouts
app/api/hcm/            Mock HCM route handlers
lib/hcm/                Typed HCM fetch client
lib/state/              QueryClient factory, query hooks, reconciliation
lib/types/              Domain model types (BalanceCell, TimeOffRequest, …)
features/employee/      Employee persona view + components
features/manager/       Manager persona view + components
components/             Shared UI primitives
mocks/                  MSW handlers + deterministic HCM store
stories/                Storybook stories
test/                   Test setup (MSW server, RTL config) + integration tests
docs/decisions/         Architecture Decision Records
TRD.md                  Living Technical Requirements Document
```

## Running tests in CI

```bash
npm run lint
npm run typecheck
npm run test:coverage   # runs tests + enforces lib/state/** coverage thresholds
npm run build-storybook
# Then in a separate process:
npm run test-storybook
```

All five must pass before merging. The CI workflow (`.github/workflows/ci.yml`) runs these as three parallel jobs: `lint-typecheck`, `test` (with coverage), and `storybook`.

## Coverage

Coverage is enforced on `lib/state/**` (the reconciliation layer — the riskiest code):

| Metric    | Threshold |
| --------- | --------- |
| Lines     | ≥ 80 %    |
| Functions | ≥ 80 %    |

Run locally with a browsable HTML report:

```bash
npm run test:coverage
# Open coverage/index.html in a browser for the full per-file breakdown
```

CI uploads the report as the `coverage-report` artifact on every run.

### Test taxonomy

| Layer            | Files                                                       | What it guards                                                                              |
| ---------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Unit             | `test/hcm.test.ts`, `test/types.test.ts`                    | HCM client errors, store idempotency, reconciliation pure functions, branded-type contracts |
| Component        | `test/employee-view.test.tsx`, `test/manager-view.test.tsx` | Per-view rendering for every named UI state; hook-to-DOM wiring; data-testid contracts      |
| Integration      | `test/data-layer.test.tsx`, `test/lifecycle.test.tsx`       | Full request lifecycle across both personas; all 8 CLAUDE.md invariants end-to-end          |
| Regression guard | `test/regression-guard.test.tsx`                            | Six named guards with inline docs of the exact code paths they protect                      |
| Interaction      | `stories/*.stories.tsx` (`play()`)                          | User-gesture flows in a real Chromium browser via Storybook + Playwright                    |

See [TRD.md §8](./TRD.md) for the full layering rationale and split defense.

---

## Driving employee view states locally

Use these seed/flag combinations in `mocks/seed.ts` or Storybook story params to exercise each UI state.

### Normal (multi-row employee)

Start the dev server with the default seed. Navigate to `/` and choose `emp-3` — it has three
location rows (loc-us, loc-eu, loc-apac).

### Stale indicator

Return a cell with `asOf` older than `STALE_THRESHOLD_MS` (30 s). In a Storybook story, override
the `/api/hcm/balances` handler to return `asOf: new Date(Date.now() - 60_000).toISOString()`.

### Optimistic pending

Pass a never-resolving MSW handler for `POST /api/hcm/balance`. The submit button triggers an
immediate decrement and the "Submitting…" banner while the write is in-flight.

```ts
// In a Storybook story or test:
server.use(http.post("/api/hcm/balance", () => new Promise<never>(() => {})));
```

### Approved

Use the default seed and submit with valid days (≤ available). The confirmed banner appears once
the verify-GET returns a version higher than the snapshot.

### Rolled-back (HCM rejection)

Force a 409 from the write endpoint:

```ts
server.use(
  http.post("/api/hcm/balance", () =>
    HttpResponse.json(
      { message: "Insufficient balance", code: "insufficient_balance", currentBalance: 0 },
      { status: 409 }
    )
  )
);
```

### Silent-wrong recovered

Seed the store with the `silentWrong` flag — HCM returns 200 but doesn't apply the write, the
verify-GET detects the unchanged version, and the UI rolls back:

```ts
import { seedStore } from "@/mocks/hcmStore";
import { FULL_SEED, FailureFlags } from "@/mocks/seed";
seedStore(FULL_SEED, FailureFlags.silentWrong());
```

### Mid-session refresh (balance updated notice)

Call the anniversary endpoint while the form has typed input:

```bash
curl -X POST http://localhost:3000/api/hcm/admin/anniversary \
  -H "Content-Type: application/json" \
  -d '{"employeeId":"emp-1","locationId":"loc-us","bonus":5}'
```

Then trigger a per-cell refetch (e.g. invalidate in the browser console:
`window.__queryClient__.invalidateQueries({queryKey:["balance","emp-1","loc-us"]})`).
The "balance updated" notice appears; any typed input in the form is preserved.

---

## Driving manager view states locally

### Loading

Override `GET /api/hcm/requests` with a never-resolving handler.

### Normal (pending list)

Use `resetToFullSeedWithRequests()` — two requests appear (req-1 for emp-1/loc-us at 3 days,
req-2 for emp-2/loc-eu at 2 days).

### Balance revalidating

Open any request. The per-cell GET fires on mount; if it is slow (add latency flag), the
"Validating…" spinner stays visible until the response arrives.

### Approve blocked (balance insufficient)

Seed with insufficient balance, then open the request:

```ts
import { seedStore } from "@/mocks/hcmStore";
import { PENDING_REQUESTS_SEED } from "@/mocks/seed";
import { seedRequests } from "@/mocks/requestsStore";
seedStore([{ employeeId: "emp-1", locationId: "loc-us", available: 2 }]);
seedRequests(PENDING_REQUESTS_SEED); // req-1 requests 3 days
```

Open req-1 → `balance-insufficient-warning` appears, Approve is disabled.

### Approved

Use the default seed (balance ≥ days). Open req-1 and click Approve. The pessimistic flow fires
a live GET, writes the decrement, verifies, then calls the approve endpoint. `banner-approved`
appears; live balance shows 10 − 3 = 7.

### Denied

Open any request and click Deny. No balance mutation occurs; `banner-denied` appears.

### HCM rejected on approve

Force POST `/api/hcm/balance` to return 409. Click Approve → optimistic decrement applied → POST
returns 409 → `onError` restores snapshot → `banner-rolled-back` appears, balance back to 10.

### Silent-wrong on approve recovered

```ts
seedStore(FULL_SEED, FailureFlags.silentWrong());
```

Click Approve → POST returns 200 → verify-GET detects unchanged version → treated as silent-wrong
→ rollback → `banner-rolled-back` appears, `live-balance` shows 10.

---

## Storybook state matrix

See [`docs/storybook-state-matrix.md`](./docs/storybook-state-matrix.md) for the full table of
states → stories → mock configs → expected observations.
