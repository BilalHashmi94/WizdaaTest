/**
 * Module 4 — Manager view component tests.
 *
 * MSW handles all network requests (test/setup.ts). Fresh QueryClient per test.
 *
 * Invariant coverage:
 *   MV-1  pending list renders with correct per-request details
 *   MV-2  opening a request triggers an authoritative balance read
 *   MV-3  balance insufficient at open → approve blocked with explanation
 *   MV-4  happy approve → confirmed, balance decremented and finalized
 *   MV-5  deny → denied, balance unchanged
 *   MV-6  HCM rejects approve write → rolled back, recoverable error
 *   MV-7  silent-wrong on approve → rolled back, manager informed
 *   MV-8  empty pending state
 *   MV-9  concurrency: anniversary between open and approve reflected at click time
 */
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { http, HttpResponse } from "msw";

import { server } from "@/mocks/server";
import { seedStore, triggerAnniversary } from "@/mocks/hcmStore";
import { seedRequests } from "@/mocks/requestsStore";
import {
  FULL_SEED,
  PENDING_REQUESTS_SEED,
  FailureFlags,
  E,
  L,
  resetToFullSeedWithRequests,
} from "@/mocks/seed";
import type { BalanceCell } from "@/lib/types";
import { ManagerView } from "@/features/manager";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: Infinity },
      mutations: { retry: 0 },
    },
  });
}

function renderManager(qc?: QueryClient) {
  const queryClient = qc ?? makeTestClient();
  render(
    <QueryClientProvider client={queryClient}>
      <ManagerView />
    </QueryClientProvider>
  );
  return { queryClient };
}

async function openRequest(requestId: string) {
  await waitFor(() => expect(screen.getByTestId(`request-item-${requestId}`)).toBeInTheDocument());
  await userEvent.click(screen.getByTestId(`request-item-${requestId}`));
  await waitFor(() => expect(screen.getByTestId("request-detail")).toBeInTheDocument());
}

// ─── Setup ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  resetToFullSeedWithRequests();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("MV-1 pending list", () => {
  it("renders all pending requests with employee, location, and days", async () => {
    renderManager();
    await waitFor(() => {
      expect(screen.getByTestId("request-item-req-1")).toBeInTheDocument();
      expect(screen.getByTestId("request-item-req-2")).toBeInTheDocument();
    });
    expect(screen.getByTestId("days-req-1")).toHaveTextContent("3");
    expect(screen.getByTestId("days-req-2")).toHaveTextContent("2");
  });
});

describe("MV-2 opening triggers authoritative balance read", () => {
  it("displays the live balance after opening a request", async () => {
    // Override balance read to return a distinct value (20) to prove a fresh GET fired
    server.use(
      http.get("/api/hcm/balance", ({ request: req }) => {
        const url = new URL(req.url);
        if (
          url.searchParams.get("employeeId") === "emp-1" &&
          url.searchParams.get("locationId") === "loc-us"
        ) {
          return HttpResponse.json({
            employeeId: E("emp-1"),
            locationId: L("loc-us"),
            available: 20,
            asOf: new Date().toISOString(),
            version: 99,
          } satisfies BalanceCell);
        }
        return HttpResponse.json({
          employeeId: url.searchParams.get("employeeId"),
          locationId: url.searchParams.get("locationId"),
          available: 0,
          asOf: new Date().toISOString(),
          version: 1,
        });
      })
    );

    renderManager();
    await openRequest("req-1");

    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("20"));
  });
});

describe("MV-3 balance insufficient → approve blocked", () => {
  it("disables approve and shows warning when live balance < days requested", async () => {
    // emp-1/loc-us has 2 days available; req-1 requests 3
    seedStore([
      { employeeId: "emp-1", locationId: "loc-us", available: 2 },
      { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
    ]);
    seedRequests(PENDING_REQUESTS_SEED);

    renderManager();
    await openRequest("req-1");

    await waitFor(() =>
      expect(screen.getByTestId("balance-insufficient-warning")).toBeInTheDocument()
    );
    expect(screen.getByTestId("approve-button")).toBeDisabled();
    // No approve happened — no banner-approved
    expect(screen.queryByTestId("banner-approved")).not.toBeInTheDocument();
  });
});

describe("MV-4 happy approve", () => {
  it("approves request, decrements balance, shows confirmed banner", async () => {
    renderManager();
    await openRequest("req-1");

    // Wait for the opening revalidation to finish (balance 10 shown)
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("10"));
    expect(screen.getByTestId("approve-button")).not.toBeDisabled();

    await userEvent.click(screen.getByTestId("approve-button"));

    await waitFor(() => expect(screen.getByTestId("banner-approved")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Balance decremented: 10 - 3 = 7
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("7"));
  });
});

describe("MV-5 deny flow", () => {
  it("denies request without mutating balance", async () => {
    renderManager();
    await openRequest("req-1");

    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("10"));
    await userEvent.click(screen.getByTestId("deny-button"));

    await waitFor(() => expect(screen.getByTestId("banner-denied")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Balance unchanged — no balance write happened
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("10"));
  });
});

describe("MV-6 HCM rejects approve write", () => {
  it("rolls back and shows recoverable error when POST /api/hcm/balance returns 409", async () => {
    server.use(
      http.post("/api/hcm/balance", () =>
        HttpResponse.json(
          { message: "Insufficient balance", code: "insufficient_balance", currentBalance: 10 },
          { status: 409 }
        )
      )
    );

    renderManager();
    await openRequest("req-1");
    await waitFor(() => expect(screen.getByTestId("approve-button")).not.toBeDisabled());

    await userEvent.click(screen.getByTestId("approve-button"));

    await waitFor(() => expect(screen.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Request not left falsely approved
    expect(screen.queryByTestId("banner-approved")).not.toBeInTheDocument();
    // Balance rolled back to 10
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("10"));
  });
});

describe("MV-7 silent-wrong on approve", () => {
  it("detects silent-wrong and rolls back; manager informed without false approval", async () => {
    seedStore(FULL_SEED, FailureFlags.silentWrong());
    seedRequests(PENDING_REQUESTS_SEED);

    renderManager();
    await openRequest("req-1");
    await waitFor(() => expect(screen.getByTestId("approve-button")).not.toBeDisabled());

    await userEvent.click(screen.getByTestId("approve-button"));

    await waitFor(() => expect(screen.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
    expect(screen.queryByTestId("banner-approved")).not.toBeInTheDocument();
    // Balance restored to 10 (not false 7)
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("10"));
  });
});

describe("MV-8 empty pending state", () => {
  it("shows empty state when no pending requests exist", async () => {
    seedRequests([]);

    renderManager();
    await waitFor(() => expect(screen.getByTestId("empty-requests")).toBeInTheDocument());
    expect(screen.queryByTestId("pending-request-list")).not.toBeInTheDocument();
  });
});

describe("MV-9 concurrency: anniversary between open and approve", () => {
  it("reflects post-anniversary balance at approve-click time and approves successfully", async () => {
    renderManager();
    await openRequest("req-1");

    // Wait for opening revalidation: balance = 10
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("10"));

    // External event: anniversary adds 5 days → balance now 15, version bumps
    act(() => {
      triggerAnniversary(E("emp-1"), L("loc-us"), 5);
    });

    // Manager clicks approve — revalidation in mutationFn reads the post-anniversary balance (15)
    await userEvent.click(screen.getByTestId("approve-button"));

    // 15 >= 3 → approve proceeds → final balance 15 - 3 = 12
    await waitFor(() => expect(screen.getByTestId("banner-approved")).toBeInTheDocument(), {
      timeout: 5000,
    });
    await waitFor(() => expect(screen.getByTestId("live-balance")).toHaveTextContent("12"));
  });
});
