/**
 * Module 3 — Employee view component tests.
 *
 * All network requests are handled by MSW (wired in test/setup.ts).
 * Each test creates a fresh QueryClient (staleTime: Infinity) so no background
 * refetches overwrite controlled test state.
 *
 * Invariant coverage:
 *   EV-1  multi-location employee: all per-location rows rendered
 *   EV-2  loading state visible while corpus is in-flight
 *   EV-3  empty state when employee has no locations
 *   EV-4  optimistic decrement visible immediately on submit (pending banner)
 *   EV-5  approved path: confirmed banner shows remaining authoritative balance
 *   EV-6  rolled-back path: original balance restored, recoverable banner
 *   EV-7  silent-wrong: rolled-back banner, balance restored to pre-submit value
 *   EV-8  stale indicator appears for cell with old asOf
 *   EV-9  mid-session refresh updates display without destroying form input
 *   EV-10 client-side guard: requesting > balance → validation error, no POST fired
 */
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { http, HttpResponse } from "msw";

import { server } from "@/mocks/server";
import { seedStore } from "@/mocks/hcmStore";
import { FULL_SEED, FailureFlags, E, L } from "@/mocks/seed";
import { balanceQueryKey, balanceCorpusQueryKey, toEmployeeId } from "@/lib/types";
import type { BalanceCell } from "@/lib/types";
import { EmployeeView } from "@/features/employee";
import { STALE_THRESHOLD_MS } from "@/lib/state";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Fresh QueryClient with staleTime: Infinity to prevent background refetches in tests. */
function makeTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: 0 },
    },
  });
}

function renderEmployee(employeeId = "emp-1", qc?: QueryClient) {
  const queryClient = qc ?? makeTestClient();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <EmployeeView employeeId={toEmployeeId(employeeId)} />
    </QueryClientProvider>
  );
  return { ...result, queryClient };
}

/** Click a balance cell to open the form for that location. */
async function selectLocation(locationId: string) {
  await waitFor(() => expect(screen.getByTestId(`balance-cell-${locationId}`)).toBeInTheDocument());
  await userEvent.click(screen.getByTestId(`balance-cell-${locationId}`));
  await waitFor(() => expect(screen.getByTestId("days-input")).toBeInTheDocument());
}

// ─── Setup ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  seedStore(FULL_SEED);
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("EV-1 multi-location employee", () => {
  it("renders one balance row per location for emp-3 (3 locations)", async () => {
    renderEmployee("emp-3");
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-loc-us")).toBeInTheDocument();
      expect(screen.getByTestId("balance-cell-loc-eu")).toBeInTheDocument();
      expect(screen.getByTestId("balance-cell-loc-apac")).toBeInTheDocument();
    });
    // Balances are per-location and not collapsed
    expect(screen.getByTestId("available-loc-us")).toHaveTextContent("15");
    expect(screen.getByTestId("available-loc-eu")).toHaveTextContent("7");
    expect(screen.getByTestId("available-loc-apac")).toHaveTextContent("12");
  });
});

describe("EV-2 loading state", () => {
  it("shows loading indicator while corpus is in-flight", async () => {
    server.use(http.get("/api/hcm/balances", () => new Promise<never>(() => {})));
    renderEmployee("emp-1");
    expect(screen.getByTestId("employee-view-loading")).toBeInTheDocument();
    expect(screen.getByTestId("employee-view-loading")).toHaveAttribute("aria-busy", "true");
  });
});

describe("EV-3 empty state", () => {
  it("shows empty message when employee has no locations", async () => {
    // getAllBalances() parses response as BalanceCell[] — return bare array, not {cells,costly}
    server.use(http.get("/api/hcm/balances", () => HttpResponse.json([])));
    renderEmployee("emp-99");
    await waitFor(() => expect(screen.getByTestId("empty-locations")).toBeInTheDocument());
    expect(screen.queryByTestId("balance-list")).not.toBeInTheDocument();
  });
});

describe("EV-4 optimistic pending", () => {
  it("shows pending banner immediately after submit while write is in-flight", async () => {
    // POST never resolves — mutation stays in-flight
    server.use(http.post("/api/hcm/balance", () => new Promise<never>(() => {})));
    renderEmployee("emp-1");
    await selectLocation("loc-us");

    await userEvent.type(screen.getByTestId("days-input"), "3");
    await userEvent.click(screen.getByTestId("submit-button"));

    await waitFor(() => expect(screen.getByTestId("banner-pending")).toBeInTheDocument());
    // Optimistic decrement: 10 - 3 = 7 shown while pending
    expect(screen.getByTestId("available-loc-us")).toHaveTextContent("7");
    // Form submit button is disabled while pending
    expect(screen.getByTestId("submit-button")).toBeDisabled();
  });
});

describe("EV-5 approved path", () => {
  it("shows confirmed banner with authoritative remaining balance after successful write", async () => {
    renderEmployee("emp-1");
    await selectLocation("loc-us");

    await userEvent.type(screen.getByTestId("days-input"), "3");
    await userEvent.click(screen.getByTestId("submit-button"));

    await waitFor(() => expect(screen.getByTestId("banner-confirmed")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Confirmed balance is authoritative (verified via GET after POST)
    expect(screen.getByTestId("banner-confirmed")).toHaveTextContent("7");
    // Form hides after confirmation
    expect(screen.queryByTestId("request-form")).not.toBeInTheDocument();
  });
});

describe("EV-6 rolled-back path", () => {
  it("restores original balance and shows recoverable banner on HCM rejection", async () => {
    server.use(
      http.post("/api/hcm/balance", () =>
        HttpResponse.json(
          {
            message: "Insufficient balance",
            code: "insufficient_balance",
            currentBalance: 10,
          },
          { status: 409 }
        )
      )
    );
    renderEmployee("emp-1");
    await selectLocation("loc-us");

    await userEvent.type(screen.getByTestId("days-input"), "3");
    await userEvent.click(screen.getByTestId("submit-button"));

    await waitFor(() => expect(screen.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Balance rolled back to original 10
    expect(screen.getByTestId("available-loc-us")).toHaveTextContent("10");
    // Retry button is present so user can recover
    expect(screen.getByTestId("retry-button")).toBeInTheDocument();
  });
});

describe("EV-7 silent-wrong recovered", () => {
  it("rolls back and informs the user when HCM returns 200 without applying the write", async () => {
    seedStore(FULL_SEED, FailureFlags.silentWrong());
    renderEmployee("emp-1");
    await selectLocation("loc-us");

    await userEvent.type(screen.getByTestId("days-input"), "3");
    await userEvent.click(screen.getByTestId("submit-button"));

    await waitFor(() => expect(screen.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Balance restored to authoritative value (10, not optimistic 7)
    expect(screen.getByTestId("available-loc-us")).toHaveTextContent("10");
  });
});

describe("EV-8 stale indicator", () => {
  it("shows stale indicator for cells with asOf older than threshold", async () => {
    // Pre-populate cache with stale cell so per-cell GET is skipped (staleTime: Infinity)
    const staleAsOf = new Date(Date.now() - STALE_THRESHOLD_MS - 5_000).toISOString();
    const staleCell: BalanceCell = {
      employeeId: E("emp-1"),
      locationId: L("loc-us"),
      available: 10,
      asOf: staleAsOf,
      version: 1,
    };
    const qc = makeTestClient();
    qc.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), staleCell);
    qc.setQueryData(balanceCorpusQueryKey(), {
      cells: [staleCell],
      costly: true,
    });

    renderEmployee("emp-1", qc);

    await waitFor(() => expect(screen.getByTestId("balance-cell-loc-us")).toBeInTheDocument());
    expect(screen.getByTestId("stale-loc-us")).toBeInTheDocument();
  });
});

describe("EV-9 mid-session refresh", () => {
  it("updates displayed balance without destroying in-progress form input", async () => {
    const { queryClient } = renderEmployee("emp-1");
    await selectLocation("loc-us");

    // User starts typing — half-filled form
    await userEvent.type(screen.getByTestId("days-input"), "3");
    expect(screen.getByTestId("days-input")).toHaveValue(3);

    // External mutation arrives (e.g. anniversary bonus) — simulate via direct cache update
    const key = balanceQueryKey(E("emp-1"), L("loc-us"));
    const current = queryClient.getQueryData<BalanceCell>(key);
    expect(current).toBeDefined();
    act(() => {
      queryClient.setQueryData(key, {
        ...current!,
        available: current!.available + 5,
        version: current!.version + 1,
        asOf: new Date().toISOString(),
      });
    });

    // Balance-updated notice appears
    await waitFor(() => expect(screen.getByTestId("balance-updated-notice")).toBeInTheDocument());
    // Form input is preserved (not wiped by the balance change)
    expect(screen.getByTestId("days-input")).toHaveValue(3);
    // New balance is shown
    expect(screen.getByTestId("available-loc-us")).toHaveTextContent("15");
  });
});

describe("EV-10 client-side validation guard", () => {
  it("blocks submission when requested days exceed displayed balance without making a network request", async () => {
    let postFired = false;
    server.use(
      http.post("/api/hcm/balance", () => {
        postFired = true;
        return HttpResponse.json({}, { status: 200 });
      })
    );

    renderEmployee("emp-1");
    await selectLocation("loc-us");

    // Request more days than available (10)
    await userEvent.type(screen.getByTestId("days-input"), "99");
    await userEvent.click(screen.getByTestId("submit-button"));

    expect(screen.getByTestId("validation-error")).toBeInTheDocument();
    expect(screen.getByTestId("validation-error")).toHaveTextContent("99");
    expect(postFired).toBe(false);
    expect(screen.queryByTestId("banner-pending")).not.toBeInTheDocument();

    // Accessibility: input is described by the error
    const input = screen.getByTestId("days-input");
    expect(input).toHaveAttribute("aria-describedby");
  });
});
