import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { triggerAnniversary } from "@/mocks/hcmStore";
import type { EmployeeId, LocationId } from "@/lib/types";

/**
 * POST /api/hcm/admin/anniversary — simulate HCM granting an anniversary / year-refresh bonus.
 *
 * Body: { employeeId, locationId, bonus }
 *
 * Test-harness only. In production this mutation would arrive via a HCM webhook or
 * long-poll — this endpoint lets tests and Storybook trigger it deterministically.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || !body.employeeId || !body.locationId || body.bonus == null) {
    return NextResponse.json({ message: "Invalid request body" }, { status: 400 });
  }

  const updated = triggerAnniversary(
    body.employeeId as EmployeeId,
    body.locationId as LocationId,
    body.bonus as number
  );

  if (!updated) {
    return NextResponse.json(
      { message: "Cell not found", code: "invalid_dimension" },
      { status: 404 }
    );
  }

  return NextResponse.json(updated);
}
