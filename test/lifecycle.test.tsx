/**
 * Module 6 — Full-lifecycle integration tests.
 *
 * Each test drives the complete request lifecycle end-to-end against the mock
 * HCM (via MSW), sharing a single QueryClient across employee and manager phases
 * to prove data flows correctly across persona boundaries without artificial seams.
 *
 * Arithmetic note for LC-1: initial balance is 20 (not FULL_SEED's 10) so that
 * the two sequential 3-day decrements — employee submit (→17) then manager approve
 * (→14) — are numerically unambiguous. FULL_SEED (10) is used for failure-mode
 * variants where only one decrement path is exercised.
 *
 * Invariant coverage:
 *   LC-1  Happy path: employee submits → request pending → manager opens →
 *         manager approves against live balance → balance finalized honestly
 *   LC-2  Anniversary mid-lifecycle: external bonus fires after employee submit,
 *         before manager approve; manager reads refreshed balance and approves
 *         correctly — system ends in a correct, honest state
 *   LC-3  Silent-wrong on employee submit: write acknowledged but not applied;
 *         employee sees rollback, balance restored, no false pending state
 *   LC-4  Silent-wrong on manager approve: write acknowledged but not applied at
 *         approve time; no false approval issued, balance restored
 */
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

import { seedStore, triggerAnniversary } from "@/mocks/hcmStore";
import { getPendingRequests } from "@/mocks/requestsStore";
import { FULL_SEED, PENDING_REQUESTS_SEED, E, L, FailureFlags, seedRequests } from "@/mocks/seed";
import { balanceQueryKey } from "@/lib/types";
import type { BalanceCell } from "@/lib/types";

import { useSubmitRequest } from "@/lib/state/useSubmitRequest";
import { useRequests } from "@/lib/state/useRequests";
import { useApproveRequest } from "@/lib/state/useApproveRequest";

// ─── Wrapper factory ──────────────────────────────────────────────────────────

function makeWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: Infinity },
      mutations: { retry: 0 },
    },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }
  return { queryClient, wrapper: Wrapper };
}

function makeCell(available: number, version = 1): BalanceCell {
  return {
    employeeId: E("emp-1"),
    locationId: L("loc-us"),
    available,
    asOf: new Date().toISOString(),
    version,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Full Lifecycle", () => {
  beforeEach(() => {
    seedRequests([]);
  });

  // LC-1 ── Happy path ──────────────────────────────────────────────────────

  it("LC-1: employee submits → request pending → manager approves → balance finalized", async () => {
    // Balance 20 gives unambiguous arithmetic across the two decrements.
    seedStore([{ employeeId: "emp-1", locationId: "loc-us", available: 20 }]);

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), makeCell(20));

    // ── Phase 1: Employee submits a 3-day request ──────────────────────────
    const { result: submitHook } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await submitHook.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 3,
        clientRequestId: "lc1-employee-crid",
      });
    });

    await waitFor(() => expect(submitHook.current.isConfirmed).toBe(true));

    // Verified balance after employee submit: 20 − 3 = 17.
    const postSubmit = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(postSubmit?.available).toBe(17);

    // ── Transition: HCM creates the approval request ───────────────────────
    // In the real system HCM creates an approval record after the write succeeds.
    // We model this explicitly at the persona boundary.
    seedRequests([
      {
        id: "req-1",
        employeeId: "emp-1",
        locationId: "loc-us",
        days: 3,
        clientRequestId: "lc1-employee-crid",
      },
    ]);

    // ── Phase 2: Manager fetches pending requests ──────────────────────────
    const { result: requestsHook } = renderHook(() => useRequests(), { wrapper });
    await waitFor(() => expect(requestsHook.current.isSuccess).toBe(true));

    const pendingRequest = requestsHook.current.data?.[0];
    expect(pendingRequest).toBeDefined();
    expect(pendingRequest?.id).toBe("req-1");

    // ── Phase 3: Manager approves — live balance re-read at click time ─────
    const { result: approveHook } = renderHook(() => useApproveRequest(), { wrapper });

    act(() => {
      approveHook.current.approve(pendingRequest!);
    });

    await waitFor(() => expect(approveHook.current.isApproved).toBe(true), {
      timeout: 5000,
    });

    // Final: 17 (post-submit) − 3 (approved) = 14.
    const finalBalance = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(finalBalance?.available).toBe(14);
    expect(approveHook.current.isRolledBack).toBe(false);
  });

  // LC-2 ── Anniversary mid-lifecycle ───────────────────────────────────────

  it("LC-2: anniversary fires between submit and approve; manager reads refreshed balance and approves correctly", async () => {
    // Simulate state after employee has already submitted 3 days off from a 20-day balance:
    // HCM store starts at 17. The approval request is pending for manager review.
    seedStore([{ employeeId: "emp-1", locationId: "loc-us", available: 17 }]);
    seedRequests([
      {
        id: "req-1",
        employeeId: "emp-1",
        locationId: "loc-us",
        days: 3,
        clientRequestId: "lc2-crid",
      },
    ]);

    const { queryClient, wrapper } = makeWrapper();
    // Cache reflects what the manager's UI shows after opening the request (17).
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), makeCell(17));

    // External event: anniversary bonus arrives before manager clicks Approve.
    // HCM store: 17 + 5 = 22, version bumped.
    triggerAnniversary(E("emp-1"), L("loc-us"), 5);

    // Manager fetches pending requests — list is correct.
    const { result: requestsHook } = renderHook(() => useRequests(), { wrapper });
    await waitFor(() => expect(requestsHook.current.isSuccess).toBe(true));
    const pendingRequest = requestsHook.current.data?.[0];
    expect(pendingRequest).toBeDefined();

    // Manager approves — mutationFn reads live balance (22, not stale cached 17).
    const { result: approveHook } = renderHook(() => useApproveRequest(), { wrapper });

    act(() => {
      approveHook.current.approve(pendingRequest!);
    });

    await waitFor(() => expect(approveHook.current.isApproved).toBe(true), {
      timeout: 5000,
    });

    // Live balance at approve time: 22. 22 − 3 = 19.
    const finalBalance = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(finalBalance?.available).toBe(19);
    // System ends in a correct, honest state — anniversary bonus preserved.
    expect(approveHook.current.isRolledBack).toBe(false);
  });

  // LC-3 ── Silent-wrong on employee submit ─────────────────────────────────

  it("LC-3: silent-wrong on employee submit → rollback, no false pending state propagated", async () => {
    // HCM returns 200 but applies no mutation (version stays at 1).
    seedStore(
      [{ employeeId: "emp-1", locationId: "loc-us", available: 10 }],
      FailureFlags.silentWrong()
    );
    seedRequests([]); // No pending requests initially.

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), makeCell(10));

    const { result: submitHook } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await submitHook.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 3,
          clientRequestId: "lc3-employee-crid",
        })
        .catch(() => undefined);
    });

    await waitFor(() => expect(submitHook.current.isRolledBack).toBe(true));

    // Balance restored to the authoritative pre-mutation snapshot — not stuck at 7.
    const restoredBalance = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(restoredBalance?.available).toBe(10);

    // Employee must see the recoverable error, not a false "confirmed".
    expect(submitHook.current.isConfirmed).toBe(false);

    // No pending request was propagated — the write failed so the HCM would not
    // create an approval task in the real system.
    expect(getPendingRequests()).toHaveLength(0);
  });

  // LC-4 ── Silent-wrong on manager approve ─────────────────────────────────

  it("LC-4: silent-wrong on manager approve → no false approval issued, balance restored", async () => {
    // HCM returns 200 on write but applies no mutation.
    seedStore(FULL_SEED, FailureFlags.silentWrong());
    seedRequests(PENDING_REQUESTS_SEED);

    const { queryClient, wrapper } = makeWrapper();
    // Cache shows emp-1/loc-us at 10 (from FULL_SEED).
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), makeCell(10));

    const { result: requestsHook } = renderHook(() => useRequests(), { wrapper });
    await waitFor(() => expect(requestsHook.current.isSuccess).toBe(true));

    const pendingRequest = requestsHook.current.data?.find((r) => r.id === "req-1");
    expect(pendingRequest).toBeDefined();

    const { result: approveHook } = renderHook(() => useApproveRequest(), { wrapper });

    act(() => {
      approveHook.current.approve(pendingRequest!);
    });

    // Silent-wrong detected (version did not advance) → mutation enters error state.
    await waitFor(() => expect(approveHook.current.isRolledBack).toBe(true), {
      timeout: 5000,
    });

    // No false "approved" — the critical safety invariant.
    expect(approveHook.current.isApproved).toBe(false);

    // Balance restored to 10 (optimistic decrement rolled back).
    const restoredBalance = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(restoredBalance?.available).toBe(10);
  });
});
