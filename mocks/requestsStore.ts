/**
 * In-memory pending-request store shared by Next.js route handlers and MSW handlers.
 *
 * Seeded independently of `hcmStore` — request status and HCM balance are separate concerns.
 * Call `seedRequests` in `beforeEach` for any test that mutates request state.
 */
import type { TimeOffRequest, RequestStatus, RequestId } from "@/lib/types";
import { toEmployeeId, toLocationId, toRequestId } from "@/lib/types";

// ─── Seed shape ────────────────────────────────────────────────────────────────

export interface RequestSeedEntry {
  id: string;
  employeeId: string;
  locationId: string;
  days: number;
  clientRequestId: string;
}

// ─── Store ─────────────────────────────────────────────────────────────────────

let store: TimeOffRequest[] = [];

export function seedRequests(entries: RequestSeedEntry[]): void {
  store = entries.map((e) => ({
    id: toRequestId(e.id),
    employeeId: toEmployeeId(e.employeeId),
    locationId: toLocationId(e.locationId),
    days: e.days,
    status: "pending" as RequestStatus,
    submittedAt: new Date().toISOString(),
    clientRequestId: e.clientRequestId,
  }));
}

export function getRequests(): TimeOffRequest[] {
  return [...store];
}

export function getPendingRequests(): TimeOffRequest[] {
  return store.filter((r) => r.status === "pending");
}

/**
 * Update a request by id. Returns null if not found.
 */
// Self-seed on module load in non-test environments so the manager view has demo requests.
// Tests set NODE_ENV=test and always call seedRequests() in beforeEach — this block is skipped.
if (process.env.NODE_ENV !== "test") {
  seedRequests([
    {
      id: "req-1",
      employeeId: "emp-1",
      locationId: "loc-us",
      days: 3,
      clientRequestId: "demo-req-1",
    },
    {
      id: "req-2",
      employeeId: "emp-2",
      locationId: "loc-eu",
      days: 2,
      clientRequestId: "demo-req-2",
    },
  ]);
}

export function updateRequest(
  id: RequestId | string,
  patch: Partial<TimeOffRequest>
): TimeOffRequest | null {
  const idx = store.findIndex((r) => r.id === id);
  if (idx === -1) return null;
  store[idx] = { ...store[idx], ...patch };
  return store[idx];
}
