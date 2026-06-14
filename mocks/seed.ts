/**
 * Deterministic seed fixtures for tests and Storybook.
 *
 * Rules:
 * - `FULL_SEED` is the canonical multi-employee, multi-location fixture used
 *    by all Module 1 harness tests. Never mutate it; pass it to `seedStore`.
 * - Named sub-sets (e.g. `SINGLE_EMPLOYEE_SEED`) are for stories that need
 *    a simpler context.
 * - `makeFailureFlags` returns pre-built flag objects for each failure scenario
 *    so tests don't have to inline magic literals.
 */
import type { HCMFlags, SeedEntry } from "@/mocks/hcmStore";
import { seedStore } from "@/mocks/hcmStore";
import type { RequestSeedEntry } from "@/mocks/requestsStore";
import { seedRequests } from "@/mocks/requestsStore";
import { toEmployeeId, toLocationId } from "@/lib/types";
import type { EmployeeId, LocationId } from "@/lib/types";

// ─── Typed ID helpers ─────────────────────────────────────────────────────────

/** Type-safe shorthand used throughout tests. */
export const E = (id: string): EmployeeId => toEmployeeId(id);
export const L = (id: string): LocationId => toLocationId(id);

// ─── Fixtures ─────────────────────────────────────────────────────────────────

/**
 * Three employees across three locations (7 rows total).
 * emp-1 and emp-2 have two locations each; emp-3 has three (the "multi-row" case).
 */
export const FULL_SEED: SeedEntry[] = [
  { employeeId: "emp-1", locationId: "loc-us", available: 10 },
  { employeeId: "emp-1", locationId: "loc-eu", available: 5 },
  { employeeId: "emp-2", locationId: "loc-us", available: 8 },
  { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
  { employeeId: "emp-3", locationId: "loc-us", available: 15 },
  { employeeId: "emp-3", locationId: "loc-eu", available: 7 },
  { employeeId: "emp-3", locationId: "loc-apac", available: 12 },
];

/** Single employee, single location — for stories that need the simplest context. */
export const SINGLE_SEED: SeedEntry[] = [
  { employeeId: "emp-1", locationId: "loc-us", available: 10 },
];

/**
 * Default seed used in development and Storybook when no specific scenario is needed.
 * Alias of FULL_SEED for backwards compatibility with Module 0 consumers.
 */
export const DEFAULT_SEED: SeedEntry[] = FULL_SEED;

// ─── Failure-mode presets ─────────────────────────────────────────────────────

export const FailureFlags = {
  /** HCM returns 200 but does not apply the mutation. */
  silentWrong: (): HCMFlags => ({ silentWrong: true }),

  /**
   * HCM returns 200 but writes a divergent value (decrements by 0 regardless of request).
   * Simulates HCM acknowledging a write it didn't fully honour.
   */
  divergentWrite: (): HCMFlags => ({ divergentDelta: 0 }),

  /** Every write returns 409 version_conflict. */
  versionConflict: (): HCMFlags => ({ versionConflict: true }),

  /** Every request is delayed by `ms` milliseconds. */
  latency: (ms = 500): HCMFlags => ({ latency: true, latencyMs: ms }),

  /**
   * Every request is delayed by `ms` (default 30 s) — effectively never responds
   * within a normal test run. Use `vi.useFakeTimers()` to control the clock.
   */
  silentTimeout: (ms = 30_000): HCMFlags => ({ silentTimeout: true, latencyMs: ms }),
} as const;

// ─── Request fixtures ─────────────────────────────────────────────────────────

/**
 * Two pending requests referencing employees/locations from FULL_SEED.
 * req-1: emp-1/loc-us, 3 days (balance 10 → 7 after approve)
 * req-2: emp-2/loc-eu, 2 days (balance 3 → 1 after approve)
 */
export const PENDING_REQUESTS_SEED: RequestSeedEntry[] = [
  {
    id: "req-1",
    employeeId: "emp-1",
    locationId: "loc-us",
    days: 3,
    clientRequestId: "crid-req-1",
  },
  {
    id: "req-2",
    employeeId: "emp-2",
    locationId: "loc-eu",
    days: 2,
    clientRequestId: "crid-req-2",
  },
];

// Re-export so tests only need to import from seed.ts
export type { RequestSeedEntry };
export { seedRequests };

// ─── Convenience reset helpers ────────────────────────────────────────────────

/**
 * Reset the balance store to FULL_SEED with no failure flags.
 * Drop-in for `beforeEach` when no custom seed is needed.
 */
export function resetToFullSeed(flags?: HCMFlags): void {
  seedStore(FULL_SEED, flags);
}

/**
 * Reset both balance store and request store to canonical fixtures.
 * Use in manager-view tests that need both.
 */
export function resetToFullSeedWithRequests(flags?: HCMFlags): void {
  seedStore(FULL_SEED, flags);
  seedRequests(PENDING_REQUESTS_SEED);
}
