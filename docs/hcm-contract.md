# HCM API Contract

This document is the authoritative specification for the mock HCM endpoints used by ExampleHR. Every endpoint exists as both a Next.js route handler (`app/api/hcm/`) and an MSW handler (`mocks/handlers.ts`). Both must always be kept in sync.

---

## Base URL

`/api/hcm` (relative, served by the Next.js dev server or intercepted by MSW in tests/Storybook).

---

## Endpoints

### `GET /api/hcm/balance` — Per-cell authoritative read

Returns the current balance for a single `(employeeId, locationId)` cell. This is the cheapest and most authoritative read — callers should prefer it over the corpus after the initial hydration.

**Query parameters**

| Param        | Type     | Required | Description                 |
| ------------ | -------- | -------- | --------------------------- |
| `employeeId` | `string` | ✅       | Branded employee identifier |
| `locationId` | `string` | ✅       | Branded location identifier |

**Success response — `200 OK`**

```json
{
  "employeeId": "emp-1",
  "locationId": "loc-us",
  "available": 10,
  "asOf": "2026-06-14T00:00:00.000Z",
  "version": 3
}
```

**Response headers**

| Header       | Value   |
| ------------ | ------- |
| `x-hcm-cost` | `cheap` |

**Error responses**

| Status | `code` field        | Condition                                  |
| ------ | ------------------- | ------------------------------------------ |
| `400`  | —                   | Missing `employeeId` or `locationId`       |
| `422`  | `invalid_dimension` | `(employeeId, locationId)` pair not in HCM |

---

### `POST /api/hcm/balance` — Per-cell write (time-off request)

Decrements a balance cell by `days`. Returns the authoritative cell HCM acknowledged.

> ⚠️ A `200` response is provisional. Callers MUST verify via `GET /api/hcm/balance` afterward — HCM can return `200` while not applying the mutation (the silent-wrong failure mode).

**Request body**

```json
{
  "employeeId": "emp-1",
  "locationId": "loc-us",
  "days": 3,
  "clientRequestId": "crid-uuid-abc",
  "expectedVersion": 2
}
```

| Field             | Type                | Required | Description                                                                                                                               |
| ----------------- | ------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `employeeId`      | `string`            | ✅       | Target employee                                                                                                                           |
| `locationId`      | `string`            | ✅       | Target location                                                                                                                           |
| `days`            | `number` (positive) | ✅       | Days to request (server decrements by this amount)                                                                                        |
| `clientRequestId` | `string`            | ✅       | Idempotency key — retries with the same key must not double-decrement                                                                     |
| `expectedVersion` | `number`            | ❌       | Optimistic concurrency: the version the client read. If provided and doesn't match the stored version, HCM returns `409 version_conflict` |

**Success response — `200 OK`**

Returns the same shape as the per-cell read.

**Response headers**

| Header       | Value   |
| ------------ | ------- |
| `x-hcm-cost` | `cheap` |

**Error responses**

| Status | `code` field           | Extra fields             | Condition                                                                        |
| ------ | ---------------------- | ------------------------ | -------------------------------------------------------------------------------- |
| `400`  | —                      | —                        | Malformed request body                                                           |
| `409`  | `insufficient_balance` | `currentBalance: number` | `available - days < 0`; `currentBalance` is the true current value               |
| `409`  | `version_conflict`     | `currentVersion: number` | `expectedVersion` mismatches stored version, or `versionConflict` flag is active |
| `422`  | `invalid_dimension`    | —                        | `(employeeId, locationId)` pair not in HCM                                       |

**Idempotency**

Repeated calls with the same `clientRequestId` return the current cell state without applying another decrement. The `version` in the response will NOT be incremented on a duplicate call.

---

### `GET /api/hcm/balances` — Batch corpus

Returns all balance cells across all employees and locations. **Expensive** — use for cold hydration and periodic reconciliation only; never call on every render or focus event.

**Success response — `200 OK`**

```json
[
  { "employeeId": "emp-1", "locationId": "loc-us", "available": 10, "asOf": "...", "version": 1 },
  { "employeeId": "emp-1", "locationId": "loc-eu", "available": 5,  "asOf": "...", "version": 2 },
  ...
]
```

**Response headers**

| Header       | Value       | Purpose                                                                                     |
| ------------ | ----------- | ------------------------------------------------------------------------------------------- |
| `x-hcm-cost` | `expensive` | Signals to the data layer that this call is expensive and should not be repeated frequently |

The mock adds an artificial base delay of **300 ms** (or `latencyMs` when the latency flag is on) to reinforce the cost signal.

---

### `POST /api/hcm/admin/anniversary` — External mutation trigger

Simulates an external HCM mutation (work-anniversary bonus, start-of-year balance refresh). In production, this would arrive via a webhook or long-poll; this endpoint triggers it deterministically for tests and Storybook.

**Request body**

```json
{ "employeeId": "emp-3", "locationId": "loc-apac", "bonus": 5 }
```

| Field        | Type                | Required | Description                |
| ------------ | ------------------- | -------- | -------------------------- |
| `employeeId` | `string`            | ✅       | Target employee            |
| `locationId` | `string`            | ✅       | Target location            |
| `bonus`      | `number` (positive) | ✅       | Days to add to the balance |

**Success response — `200 OK`** — returns the updated `BalanceCell`.

**Error responses**

| Status | Condition                          |
| ------ | ---------------------------------- |
| `400`  | Malformed body                     |
| `404`  | Cell not found (invalid dimension) |

---

## Failure-mode toggles

Failure modes are set via `seedStore(entries, flags)` from `mocks/hcmStore.ts`. All modes are deterministic — they never depend on timing luck.

| Flag                                  | Type         | Effect                                                                                                                                                                                      |
| ------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `silentWrong: true`                   | boolean      | `POST /api/hcm/balance` returns `200` but does NOT decrement the balance. The follow-up authoritative `GET` will show the balance unchanged — proving the "untrustworthy success" scenario. |
| `divergentDelta: number`              | number       | `POST /api/hcm/balance` decrements by `divergentDelta` instead of the requested `days`. A `0` means balance appears unchanged; any other value means the acknowledged amount is wrong.      |
| `versionConflict: true`               | boolean      | Every `POST /api/hcm/balance` returns `409 version_conflict` regardless of the submitted version.                                                                                           |
| `latency: true` + `latencyMs: number` | boolean + ms | Adds an artificial delay of `latencyMs` (default 500 ms) to every response. Use with `vi.useFakeTimers()` for deterministic timing tests.                                                   |
| `silentTimeout: true`                 | boolean      | Adds a delay of `latencyMs ?? 30 000 ms` — effectively never responds within a real test run. Use with `vi.useFakeTimers()` to fast-forward.                                                |

**Per-request version conflict:** Send `expectedVersion` in the POST body. If it doesn't match the stored version, HCM returns `409 version_conflict` without enabling the global flag.

### Setting failure modes in tests

```typescript
import { seedStore } from "@/mocks/hcmStore";
import { FULL_SEED, FailureFlags } from "@/mocks/seed";

// In beforeEach:
seedStore(FULL_SEED); // clean state
seedStore(FULL_SEED, FailureFlags.silentWrong()); // silent-wrong mode
seedStore(FULL_SEED, FailureFlags.versionConflict()); // always 409
seedStore(FULL_SEED, FailureFlags.latency(1_000)); // 1 s delay
seedStore(FULL_SEED, FailureFlags.silentTimeout()); // 30 s delay (use fake timers)
```

### Setting failure modes in Storybook

```typescript
// In a story's decorators or parameters:
parameters: {
  msw: {
    handlers: [
      // Override the write handler with a story-specific seed
    ],
  },
},
// Or set store flags in a decorator's beforeEach equivalent:
beforeEach: () => { seedStore(FULL_SEED, { silentWrong: true }); }
```

---

## Seed format

```typescript
interface SeedEntry {
  employeeId: string;
  locationId: string;
  available: number; // starting balance in days
}
```

Versions are assigned sequentially starting from `1`. `asOf` is set to the Unix epoch (`1970-01-01T00:00:00.000Z`) so that repeated `seedStore` calls produce identical `asOf` timestamps — making corpus equality checks in tests reliable.

### Canonical fixture

```typescript
// mocks/seed.ts — FULL_SEED
[
  { employeeId: "emp-1", locationId: "loc-us", available: 10 },
  { employeeId: "emp-1", locationId: "loc-eu", available: 5 },
  { employeeId: "emp-2", locationId: "loc-us", available: 8 },
  { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
  { employeeId: "emp-3", locationId: "loc-us", available: 15 },
  { employeeId: "emp-3", locationId: "loc-eu", available: 7 },
  { employeeId: "emp-3", locationId: "loc-apac", available: 12 },
];
```

emp-3 has three location rows, demonstrating the multi-row-per-employee case.

---

## Challenge → simulation table

| Challenge (from CLAUDE.md)              | How the mock simulates it                                                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| External mutation mid-session           | `POST /api/hcm/admin/anniversary` bumps a cell's balance + version; call it in a Storybook story `play` function or mid-test to simulate a bonus arriving while the UI is open. |
| Authoritative per-cell read             | `GET /api/hcm/balance` always reflects the current store state; a post-write `GET` is the only way to confirm the write was real.                                               |
| Expensive batch corpus                  | `GET /api/hcm/balances` adds a 300 ms base delay and sets `x-hcm-cost: expensive`; the data layer should treat this as a budget-limited operation.                              |
| Untrustworthy success (silent-wrong)    | `silentWrong: true` flag — write returns `200` but balance is unchanged; a follow-up `GET` reveals the divergence.                                                              |
| Untrustworthy success (divergent write) | `divergentDelta: N` — write applies `N` instead of the requested `days`; client can only discover this by re-reading.                                                           |
| Version-conflict / stale write          | `versionConflict: true` flag or `expectedVersion` mismatch → `409 version_conflict`.                                                                                            |
| Latency / slowness                      | `latency: true, latencyMs: N` — all endpoints delay N ms; controllable with `vi.useFakeTimers()`.                                                                               |
| Silent timeout (no response)            | `silentTimeout: true` — effective 30 s delay; controllable with `vi.useFakeTimers()`.                                                                                           |
| Double-decrement prevention             | Same `clientRequestId` on repeated writes → second write is a no-op.                                                                                                            |
| Insufficient balance                    | `days > available` → `409 insufficient_balance` with `currentBalance` in the body.                                                                                              |
| Invalid dimension                       | Unknown `(employeeId, locationId)` pair → `422 invalid_dimension`.                                                                                                              |
