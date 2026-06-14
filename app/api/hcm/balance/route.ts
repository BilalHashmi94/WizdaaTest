import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getStore, getDelayMs, applyDelta } from "@/mocks/hcmStore";
import type { EmployeeId, LocationId } from "@/lib/types";

/** GET /api/hcm/balance?employeeId=&locationId= — authoritative per-cell read. */
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const employeeId = searchParams.get("employeeId") as EmployeeId | null;
  const locationId = searchParams.get("locationId") as LocationId | null;

  if (!employeeId || !locationId) {
    return NextResponse.json({ message: "Missing employeeId or locationId" }, { status: 400 });
  }

  const delay = getDelayMs();
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));

  const store = getStore();
  const cell = store.get(`${employeeId}:${locationId}`);
  if (!cell) {
    return NextResponse.json(
      { message: "Invalid dimension combination", code: "invalid_dimension" },
      { status: 422 }
    );
  }

  return NextResponse.json(cell, { headers: { "x-hcm-cost": "cheap" } });
}

/**
 * POST /api/hcm/balance — decrement a balance cell.
 *
 * Body: { employeeId, locationId, days, clientRequestId, expectedVersion? }
 * Returns: the authoritative BalanceCell after the operation.
 *
 * A 200 response is provisional — callers MUST verify via GET after any write.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || !body.employeeId || !body.locationId || body.days == null) {
    return NextResponse.json({ message: "Invalid request body" }, { status: 400 });
  }

  const {
    employeeId,
    locationId,
    days,
    clientRequestId,
    expectedVersion,
  }: {
    employeeId: EmployeeId;
    locationId: LocationId;
    days: number;
    clientRequestId: string;
    expectedVersion?: number;
  } = body;

  const delay = getDelayMs();
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));

  const store = getStore();
  const flags = store.flags ?? {};
  const key = `${employeeId}:${locationId}`;
  const cell = store.get(key);

  if (!cell) {
    return NextResponse.json(
      { message: "Invalid dimension combination", code: "invalid_dimension" },
      { status: 422 }
    );
  }

  // Global version-conflict mode — always 409 regardless of submitted version.
  if (flags.versionConflict) {
    return NextResponse.json(
      { message: "Version conflict", code: "version_conflict", currentVersion: cell.version },
      { status: 409 }
    );
  }

  // Optimistic concurrency: check submitted expectedVersion against stored version.
  if (expectedVersion !== undefined && expectedVersion !== cell.version) {
    return NextResponse.json(
      { message: "Version conflict", code: "version_conflict", currentVersion: cell.version },
      { status: 409 }
    );
  }

  // Silent-wrong: return 200 but do NOT apply the mutation.
  if (flags.silentWrong) {
    return NextResponse.json(cell, { headers: { "x-hcm-cost": "cheap" } });
  }

  // Divergent-write: apply a different delta than requested.
  const effectiveDelta = flags.divergentDelta !== undefined ? -flags.divergentDelta : -days;

  const newAvailable = cell.available + effectiveDelta;
  if (newAvailable < 0) {
    return NextResponse.json(
      {
        message: "Insufficient balance",
        code: "insufficient_balance",
        currentBalance: cell.available,
      },
      { status: 409 }
    );
  }

  const { cell: updated, idempotent } = applyDelta(
    employeeId,
    locationId,
    effectiveDelta,
    clientRequestId,
    expectedVersion
  );

  if (!updated) {
    return NextResponse.json({ message: "Cell disappeared during write" }, { status: 500 });
  }

  // If the request was idempotent, the cell was not mutated — return current state.
  return NextResponse.json(idempotent ? cell : updated, { headers: { "x-hcm-cost": "cheap" } });
}
