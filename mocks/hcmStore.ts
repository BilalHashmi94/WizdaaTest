/**
 * In-memory HCM store shared by Next.js route handlers and MSW handlers.
 *
 * Deterministic seeding via `seedStore(seed, flags?)` keeps tests non-flaky.
 * Every test that mutates state MUST call `seedStore` in `beforeEach`.
 */
import type { BalanceCell, EmployeeId, LocationId } from "@/lib/types";
import { toEmployeeId, toLocationId } from "@/lib/types";

// ─── Failure-mode flags ───────────────────────────────────────────────────────

export interface HCMFlags {
  /** Return 200 but skip the mutation — simulates "untrustworthy success". */
  silentWrong?: boolean;
  /**
   * Return 200 but write a value that diverges from what was acknowledged.
   * When set, the store decrements by `divergentDelta` instead of the requested days.
   */
  divergentDelta?: number;
  /** Always return 409 version_conflict regardless of the submitted version. */
  versionConflict?: boolean;
  /** Delay every response by `latencyMs` milliseconds. */
  latency?: boolean;
  latencyMs?: number;
  /**
   * Never respond — simulates a silent timeout.
   * Implemented as a very long delay (`latencyMs ?? 30_000 ms`).
   * Tests that need to verify this behavior should use `vi.useFakeTimers()`.
   */
  silentTimeout?: boolean;
}

// ─── Store shape ─────────────────────────────────────────────────────────────

interface HCMStore extends Map<string, BalanceCell> {
  flags?: HCMFlags;
  /** Idempotency set: tracks processed clientRequestIds to prevent double-decrement. */
  processedRequests?: Set<string>;
}

let store: HCMStore = new Map();

export function getStore(): HCMStore {
  return store;
}

// ─── Seeding ─────────────────────────────────────────────────────────────────

export interface SeedEntry {
  employeeId: string;
  locationId: string;
  available: number;
}

/**
 * Reset the store to a fully deterministic state.
 *
 * Must be called in `beforeEach` for every test that mutates HCM state.
 * Calling with the same `entries` array always produces an identical corpus,
 * because version counters are assigned sequentially from 1.
 */
export function seedStore(entries: SeedEntry[], flags?: HCMFlags): void {
  store = new Map() as HCMStore;
  store.flags = flags;
  store.processedRequests = new Set();
  let version = 1;
  for (const e of entries) {
    const key = `${e.employeeId}:${e.locationId}`;
    store.set(key, {
      employeeId: toEmployeeId(e.employeeId),
      locationId: toLocationId(e.locationId),
      available: e.available,
      asOf: new Date().toISOString(), // respects vi.useFakeTimers() so staleness tests can control the clock
      version: version++,
    });
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Returns the configured latency in ms.
 * In silentTimeout mode this is 30 000 ms so the request effectively never resolves
 * within a real test run; use `vi.useFakeTimers()` to control it.
 */
export function getDelayMs(): number {
  const f = store.flags ?? {};
  if (f.silentTimeout) return f.latencyMs ?? 30_000;
  if (f.latency) return f.latencyMs ?? 500;
  return 0;
}

// ─── Mutations ───────────────────────────────────────────────────────────────

export interface ApplyDeltaResult {
  cell: BalanceCell | null;
  idempotent: boolean;
}

/**
 * Apply `delta` to the stored cell.
 *
 * @param expectedVersion - If provided and doesn't match the stored version,
 *   the caller should return a 409 version_conflict. Pass `undefined` to skip the check.
 * @returns `{ cell, idempotent }` — `idempotent` is true when `clientRequestId` was already seen.
 */
export function applyDelta(
  employeeId: EmployeeId,
  locationId: LocationId,
  delta: number,
  clientRequestId?: string,
  expectedVersion?: number
): ApplyDeltaResult {
  const key = `${employeeId}:${locationId}`;

  // Idempotency: if this request was already processed, return the current cell unchanged.
  if (clientRequestId && store.processedRequests?.has(clientRequestId)) {
    return { cell: store.get(key) ?? null, idempotent: true };
  }

  const existing = store.get(key);
  if (!existing) return { cell: null, idempotent: false };

  // Version-conflict check (optimistic concurrency).
  if (expectedVersion !== undefined && expectedVersion !== existing.version) {
    return { cell: existing, idempotent: false }; // caller interprets as conflict
  }

  const updated: BalanceCell = {
    ...existing,
    available: existing.available + delta,
    asOf: new Date().toISOString(),
    version: existing.version + 1,
  };
  store.set(key, updated);
  if (clientRequestId) store.processedRequests?.add(clientRequestId);
  return { cell: updated, idempotent: false };
}

// Self-seed on module load in non-test environments so every module instance that loads
// this file (route handlers, instrumentation, etc.) starts with usable demo data.
// Tests set NODE_ENV=test and always call seedStore() in beforeEach — this block is skipped.
if (process.env.NODE_ENV !== "test") {
  seedStore([
    { employeeId: "emp-1", locationId: "loc-us", available: 10 },
    { employeeId: "emp-1", locationId: "loc-eu", available: 5 },
    { employeeId: "emp-2", locationId: "loc-us", available: 8 },
    { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
    { employeeId: "emp-3", locationId: "loc-us", available: 15 },
    { employeeId: "emp-3", locationId: "loc-eu", available: 7 },
    { employeeId: "emp-3", locationId: "loc-apac", available: 12 },
  ]);
}

/** Grant an anniversary / start-of-year bonus (external HCM mutation). */
export function triggerAnniversary(
  employeeId: EmployeeId,
  locationId: LocationId,
  bonus: number
): BalanceCell | null {
  const { cell } = applyDelta(employeeId, locationId, bonus);
  return cell;
}
