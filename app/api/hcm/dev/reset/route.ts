import { NextResponse } from "next/server";
import { seedStore } from "@/mocks/hcmStore";
import { seedRequests } from "@/mocks/requestsStore";

// These must match instrumentation.ts so the dev server state is identical after reset.
const DEFAULT_BALANCE_SEED = [
  { employeeId: "emp-1", locationId: "loc-us", available: 10 },
  { employeeId: "emp-1", locationId: "loc-eu", available: 5 },
  { employeeId: "emp-2", locationId: "loc-us", available: 8 },
  { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
  { employeeId: "emp-3", locationId: "loc-us", available: 15 },
  { employeeId: "emp-3", locationId: "loc-eu", available: 7 },
  { employeeId: "emp-3", locationId: "loc-apac", available: 12 },
] as const;

const DEFAULT_REQUEST_SEED = [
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
] as const;

export function POST() {
  seedStore([...DEFAULT_BALANCE_SEED]);
  seedRequests([...DEFAULT_REQUEST_SEED]);
  return NextResponse.json({ ok: true });
}
