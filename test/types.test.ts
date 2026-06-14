/**
 * Type-level tests — these are compile-time assertions that fail if the
 * domain model contracts are broken. Runtime assertions are minimal because
 * the goal is to catch type regressions, not to test JS behaviour.
 */
import { describe, it, expect } from "vitest";
import {
  type LocationId,
  type RequestStatus,
  type RequestStatusMap,
  type BalanceCell,
  type TimeOffRequest,
  assertNever,
  toEmployeeId,
  toLocationId,
  toRequestId,
  balanceQueryKey,
  balanceCorpusQueryKey,
} from "@/lib/types";

describe("domain types", () => {
  it("branded IDs are structurally distinct", () => {
    const empId = toEmployeeId("emp-1");
    const locId = toLocationId("loc-us");
    // Runtime value check — the real guard is compile-time (see the cast below).
    expect(empId).toBe("emp-1");
    expect(locId).toBe("loc-us");
    // @ts-expect-error — EmployeeId must not be assignable to LocationId
    const _bad: LocationId = empId;
    void _bad;
  });

  it("BalanceCell shape matches contract", () => {
    const cell: BalanceCell = {
      employeeId: toEmployeeId("emp-1"),
      locationId: toLocationId("loc-us"),
      available: 10,
      asOf: new Date().toISOString(),
      version: 1,
    };
    expect(cell.available).toBe(10);
    expect(cell.version).toBe(1);
  });

  it("TimeOffRequest shape includes all required fields", () => {
    const req: TimeOffRequest = {
      id: toRequestId("req-1"),
      employeeId: toEmployeeId("emp-1"),
      locationId: toLocationId("loc-us"),
      days: 3,
      status: "pending",
      submittedAt: new Date().toISOString(),
      clientRequestId: "crid-abc",
    };
    expect(req.status).toBe("pending");
    expect(req.decidedAt).toBeUndefined();
  });

  it("RequestStatusMap forces exhaustive coverage", () => {
    // This will fail to compile if a new status is added without updating the map.
    const _map: RequestStatusMap<string> = {
      draft: "Draft",
      pending: "Pending",
      approved: "Approved",
      denied: "Denied",
      rolled_back: "Rolled back",
    };
    expect(Object.keys(_map)).toHaveLength(5);
  });

  it("assertNever throws on invalid status at runtime", () => {
    const handle = (s: RequestStatus): string => {
      switch (s) {
        case "draft":
          return "draft";
        case "pending":
          return "pending";
        case "approved":
          return "approved";
        case "denied":
          return "denied";
        case "rolled_back":
          return "rolled_back";
        default:
          return assertNever(s);
      }
    };
    expect(handle("pending")).toBe("pending");
    // @ts-expect-error — intentional invalid value to test runtime guard
    expect(() => handle("unknown_status")).toThrow();
  });

  it("balanceQueryKey returns stable tuple", () => {
    const key = balanceQueryKey(toEmployeeId("emp-1"), toLocationId("loc-us"));
    expect(key).toEqual(["balance", "emp-1", "loc-us"]);
  });

  it("balanceCorpusQueryKey returns stable tuple", () => {
    expect(balanceCorpusQueryKey()).toEqual(["balance-corpus"]);
  });

  it("toRequestId constructs a branded value", () => {
    expect(toRequestId("req-42")).toBe("req-42");
  });
});
