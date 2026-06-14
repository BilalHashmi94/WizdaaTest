import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { updateRequest } from "@/mocks/requestsStore";
import type { RequestId } from "@/lib/types";

/** POST /api/hcm/requests/:id/approve — mark request as approved (balance already written). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const updated = updateRequest(id as RequestId, {
    status: "approved",
    decidedAt: new Date().toISOString(),
  });
  if (!updated) {
    return NextResponse.json({ message: "Request not found" }, { status: 404 });
  }
  return NextResponse.json(updated);
}
