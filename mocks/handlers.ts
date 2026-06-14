/**
 * MSW request handlers that exactly mirror the Next.js route handler behaviour.
 *
 * These run in Vitest (via setupServer) and Storybook (via setupWorker).
 * Any behaviour change to the route handlers MUST be reflected here so tests
 * that use MSW stay in sync with tests that hit the real server.
 */
import { http, HttpResponse } from "msw";
import { getStore, getDelayMs, applyDelta, triggerAnniversary } from "@/mocks/hcmStore";
import { getPendingRequests, updateRequest } from "@/mocks/requestsStore";
import type { EmployeeId, LocationId, RequestId } from "@/lib/types";

// ─── Per-cell read ────────────────────────────────────────────────────────────

export const balanceReadHandler = http.get("/api/hcm/balance", async ({ request }) => {
  const url = new URL(request.url);
  const employeeId = url.searchParams.get("employeeId") as EmployeeId | null;
  const locationId = url.searchParams.get("locationId") as LocationId | null;

  if (!employeeId || !locationId) {
    return HttpResponse.json({ message: "Missing params" }, { status: 400 });
  }

  const delay = getDelayMs();
  if (delay > 0) await new Promise<void>((r) => setTimeout(r, delay));

  const store = getStore();
  const cell = store.get(`${employeeId}:${locationId}`);
  if (!cell) {
    return HttpResponse.json(
      { message: "Invalid dimension", code: "invalid_dimension" },
      { status: 422 }
    );
  }
  return HttpResponse.json(cell, { headers: { "x-hcm-cost": "cheap" } });
});

// ─── Per-cell write ───────────────────────────────────────────────────────────

export const balanceWriteHandler = http.post("/api/hcm/balance", async ({ request }) => {
  const body = (await request.json()) as {
    employeeId: EmployeeId;
    locationId: LocationId;
    days: number;
    clientRequestId: string;
    expectedVersion?: number;
  };

  const delay = getDelayMs();
  if (delay > 0) await new Promise<void>((r) => setTimeout(r, delay));

  const store = getStore();
  const flags = store.flags ?? {};
  const key = `${body.employeeId}:${body.locationId}`;
  const cell = store.get(key);

  if (!cell) {
    return HttpResponse.json(
      { message: "Invalid dimension", code: "invalid_dimension" },
      { status: 422 }
    );
  }

  // Global version-conflict mode.
  if (flags.versionConflict) {
    return HttpResponse.json(
      { message: "Version conflict", code: "version_conflict", currentVersion: cell.version },
      { status: 409 }
    );
  }

  // Per-request optimistic concurrency check.
  if (body.expectedVersion !== undefined && body.expectedVersion !== cell.version) {
    return HttpResponse.json(
      { message: "Version conflict", code: "version_conflict", currentVersion: cell.version },
      { status: 409 }
    );
  }

  // Silent-wrong: return 200 without applying mutation.
  if (flags.silentWrong) {
    return HttpResponse.json(cell, { headers: { "x-hcm-cost": "cheap" } });
  }

  // Divergent-write: apply a different delta than requested.
  const effectiveDelta = flags.divergentDelta !== undefined ? -flags.divergentDelta : -body.days;

  const newAvailable = cell.available + effectiveDelta;
  if (newAvailable < 0) {
    return HttpResponse.json(
      {
        message: "Insufficient balance",
        code: "insufficient_balance",
        currentBalance: cell.available,
      },
      { status: 409 }
    );
  }

  const { cell: updated, idempotent } = applyDelta(
    body.employeeId,
    body.locationId,
    effectiveDelta,
    body.clientRequestId,
    body.expectedVersion
  );

  if (!updated) {
    return HttpResponse.json({ message: "Cell disappeared during write" }, { status: 500 });
  }

  return HttpResponse.json(idempotent ? cell : updated, {
    headers: { "x-hcm-cost": "cheap" },
  });
});

// ─── Batch corpus ─────────────────────────────────────────────────────────────

export const balancesCorpusHandler = http.get("/api/hcm/balances", async () => {
  const flagDelay = getDelayMs();
  const corpusDelay = flagDelay > 0 ? flagDelay : 300;
  await new Promise<void>((r) => setTimeout(r, corpusDelay));

  const store = getStore();
  return HttpResponse.json(Array.from(store.values()), {
    headers: { "x-hcm-cost": "expensive" },
  });
});

// ─── Anniversary trigger ──────────────────────────────────────────────────────

export const anniversaryHandler = http.post("/api/hcm/admin/anniversary", async ({ request }) => {
  const body = (await request.json()) as {
    employeeId: EmployeeId;
    locationId: LocationId;
    bonus: number;
  };

  const updated = triggerAnniversary(body.employeeId, body.locationId, body.bonus);
  if (!updated) {
    return HttpResponse.json(
      { message: "Cell not found", code: "invalid_dimension" },
      { status: 404 }
    );
  }
  return HttpResponse.json(updated);
});

// ─── Pending-requests list ────────────────────────────────────────────────────

export const requestsListHandler = http.get("/api/hcm/requests", () => {
  return HttpResponse.json(getPendingRequests());
});

// ─── Approve request ──────────────────────────────────────────────────────────

export const approveRequestHandler = http.post(
  "/api/hcm/requests/:id/approve",
  async ({ params }) => {
    const id = params.id as RequestId;
    const updated = updateRequest(id, {
      status: "approved",
      decidedAt: new Date().toISOString(),
    });
    if (!updated) {
      return HttpResponse.json({ message: "Request not found" }, { status: 404 });
    }
    return HttpResponse.json(updated);
  }
);

// ─── Deny request ─────────────────────────────────────────────────────────────

export const denyRequestHandler = http.post("/api/hcm/requests/:id/deny", async ({ params }) => {
  const id = params.id as RequestId;
  const updated = updateRequest(id, {
    status: "denied",
    decidedAt: new Date().toISOString(),
  });
  if (!updated) {
    return HttpResponse.json({ message: "Request not found" }, { status: 404 });
  }
  return HttpResponse.json(updated);
});

// ─── Default handler export ───────────────────────────────────────────────────

export const handlers = [
  balanceReadHandler,
  balanceWriteHandler,
  balancesCorpusHandler,
  anniversaryHandler,
  requestsListHandler,
  approveRequestHandler,
  denyRequestHandler,
];
