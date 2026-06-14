import { NextResponse } from "next/server";
import { getPendingRequests } from "@/mocks/requestsStore";

/** GET /api/hcm/requests — list pending time-off requests for the manager view. */
export async function GET() {
  return NextResponse.json(getPendingRequests());
}
