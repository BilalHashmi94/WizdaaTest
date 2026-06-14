/**
 * Regression guards for the ExampleHR time-off data layer.
 *
 * Each test protects a specific, named code path that has been identified as a
 * likely regression target. The test name and inline comment state:
 *   • Which invariant (from CLAUDE.md) is protected.
 *   • Exactly which lines, if removed or altered, make this test fail.
 *
 * These complement the broader integration tests (data-layer.test.tsx,
 * lifecycle.test.tsx) with tightly-scoped assertions and explicit documentation
 * so a failing CI run immediately names both the broken test AND the invariant.
 *
 * ─── HOW TO DEMONSTRATE REGREG-1 ────────────────────────────────────────────
 * 1. Open lib/state/useSubmitRequest.ts.
 * 2. Comment out the body of `onError`:
 *      // if (context?.previous !== undefined) {
 *      //   queryClient.setQueryData(balanceQueryKey(employeeId, locationId), context.previous);
 *      // }
 * 3. Run: npm test
 * 4. Failures: REGREG-1, REGREG-2, DL-4, DL-5, DL-6, LC-3.
 *    Message: "Expected 10, Received 7" — cache stuck at optimistic decrement.
 * 5. Revert the change. All tests pass.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { http, HttpResponse } from "msw";

import { server } from "@/mocks/server";
import { seedStore } from "@/mocks/hcmStore";
import {
  FULL_SEED,
  PENDING_REQUESTS_SEED,
  E,
  L,
  FailureFlags,
  seedRequests,
  resetToFullSeedWithRequests,
} from "@/mocks/seed";
import { balanceQueryKey, toRequestId } from "@/lib/types";
import type { BalanceCell, TimeOffRequest } from "@/lib/types";

import { useSubmitRequest } from "@/lib/state/useSubmitRequest";
import { useApproveRequest } from "@/lib/state/useApproveRequest";
import { getPendingWrites } from "@/lib/state/pending";

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

const CELL10: BalanceCell = {
  employeeId: E("emp-1"),
  locationId: L("loc-us"),
  available: 10,
  asOf: new Date(0).toISOString(),
  version: 1,
};

function makeRequest(overrides?: Partial<TimeOffRequest>): TimeOffRequest {
  return {
    id: toRequestId("req-1"),
    employeeId: E("emp-1"),
    locationId: L("loc-us"),
    days: 3,
    status: "pending",
    submittedAt: new Date().toISOString(),
    clientRequestId: "rg-base-crid",
    ...overrides,
  };
}

// ─── Guards ───────────────────────────────────────────────────────────────────

describe("Regression Guards", () => {
  beforeEach(() => {
    seedStore(FULL_SEED);
  });

  // REGREG-1 ── Employee submit: onError rollback ───────────────────────────

  it("REGREG-1 [guard: useSubmitRequest.onError rollback] — cache restored to pre-mutation snapshot after rejection", async () => {
    // INVARIANT 3 (CLAUDE.md): late-arriving contradictions must be recoverable.
    // CODE GUARDED: lib/state/useSubmitRequest.ts `onError`:
    //   queryClient.setQueryData(balanceQueryKey(employeeId, locationId), context.previous)
    // REGRESSION SIGNAL: "Expected 2, Received -1" — cache stuck at optimistic value.

    seedStore([{ employeeId: "emp-1", locationId: "loc-us", available: 2 }]);

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), {
      ...CELL10,
      available: 2,
    });

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    // Request 3 days with only 2 available → HCM returns 409.
    await act(async () => {
      await result.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 3,
          clientRequestId: "rr1-crid",
        })
        .catch(() => undefined);
    });

    await waitFor(() => expect(result.current.isRolledBack).toBe(true));

    // Cache must be restored to 2 — not stuck at the optimistic value (-1).
    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(2);
  });

  // REGREG-2 ── Employee submit: silent-wrong detection ────────────────────

  it("REGREG-2 [guard: useSubmitRequest.mutationFn version check] — silent-wrong treated as error, not confirmed", async () => {
    // INVARIANT 2 (CLAUDE.md): a 200 success can be wrong.
    // CODE GUARDED: lib/state/useSubmitRequest.ts `mutationFn`:
    //   if (_snapshot !== undefined && verified.version <= _snapshot.version) throw HCMError(...)
    // REGRESSION SIGNAL: isConfirmed=true with balance showing 7 (wrong) instead of 10 (authoritative).

    seedStore(
      [{ employeeId: "emp-1", locationId: "loc-us", available: 10 }],
      FailureFlags.silentWrong()
    );

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await result.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 3,
          clientRequestId: "rr2-crid",
        })
        .catch(() => undefined);
    });

    await waitFor(() => expect(result.current.isRolledBack).toBe(true));

    // Must NOT be confirmed — a silent-wrong must never look like success.
    expect(result.current.isConfirmed).toBe(false);

    // Balance restored to the authoritative 10, not the falsely-decremented 7.
    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(10);
  });

  // REGREG-3 ── Manager: moment-of-approval balance guard ──────────────────

  it("REGREG-3 [guard: useApproveRequest.mutationFn BlockedByBalanceError] — approve blocked when live balance insufficient at click time", async () => {
    // INVARIANT 6 (CLAUDE.md): manager decisions revalidate at approve time.
    // CODE GUARDED: lib/state/useApproveRequest.ts `mutationFn`:
    //   if (liveBalance.available < request.days) throw new BlockedByBalanceError(...)
    // REGRESSION SIGNAL: isApproved=true even when live balance is lower than days requested.

    // Available = 1, request = 3 days → live balance is insufficient at click time.
    seedStore([
      { employeeId: "emp-1", locationId: "loc-us", available: 1 },
      { employeeId: "emp-2", locationId: "loc-eu", available: 5 },
    ]);
    seedRequests(PENDING_REQUESTS_SEED);

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), {
      ...CELL10,
      available: 1,
    });

    const { result } = renderHook(() => useApproveRequest(), { wrapper });

    act(() => {
      result.current.approve(makeRequest());
    });

    // BlockedByBalanceError must be raised — not a write attempt.
    await waitFor(() => expect(result.current.isBlocked).toBe(true));
    expect(result.current.isApproved).toBe(false);

    // Balance unchanged: write never fired.
    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(1);
  });

  // REGREG-4 ── Manager: silent-wrong detection on approve ──────────────────

  it("REGREG-4 [guard: useApproveRequest.mutationFn verify check] — silent-wrong on approve issues no false approval", async () => {
    // INVARIANT 2 + 3 (CLAUDE.md): 200 can be wrong; false approved must not get stuck.
    // CODE GUARDED: lib/state/useApproveRequest.ts `mutationFn`:
    //   if (verified.version <= liveBalance.version) throw HCMError(...)
    // REGRESSION SIGNAL: isApproved=true despite HCM not having applied the write.

    seedStore(FULL_SEED, FailureFlags.silentWrong());
    seedRequests(PENDING_REQUESTS_SEED);

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useApproveRequest(), { wrapper });

    act(() => {
      result.current.approve(makeRequest());
    });

    await waitFor(() => expect(result.current.isRolledBack).toBe(true), { timeout: 5000 });

    // The critical invariant: no false "approved" must ever be shown to the manager.
    expect(result.current.isApproved).toBe(false);

    // Balance restored to 10 — not stuck at the optimistic 7.
    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(10);
  });

  // REGREG-5 ── Pending write lock released after rollback ──────────────────

  it("REGREG-5 [guard: useSubmitRequest.onSettled removePendingWrite] — write lock released after failed submit", async () => {
    // INVARIANT 5 (CLAUDE.md): background refresh must not clobber in-flight action.
    // CODE GUARDED: lib/state/useSubmitRequest.ts `onSettled`:
    //   removePendingWrite(queryClient, `${employeeId}:${locationId}`)
    // REGRESSION SIGNAL: after a failed write the cell remains permanently locked;
    // corpus reconciler skips it forever, and a subsequent write sees stale data.

    seedStore([{ employeeId: "emp-1", locationId: "loc-us", available: 3 }]);

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), {
      ...CELL10,
      available: 3,
    });

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    // First write: 5 days > 3 available → 409 rejection + rollback.
    await act(async () => {
      await result.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 5,
          clientRequestId: "rr5-w1",
        })
        .catch(() => undefined);
    });

    await waitFor(() => expect(result.current.isRolledBack).toBe(true));

    // Lock must be released so the corpus reconciler isn't permanently blocked.
    expect(getPendingWrites(queryClient).has("emp-1:loc-us")).toBe(false);

    // Second write: 2 days ≤ 3 available → must succeed now that lock is free.
    act(() => {
      result.current.reset();
    });

    await act(async () => {
      await result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 2,
        clientRequestId: "rr5-w2",
      });
    });

    await waitFor(() => expect(result.current.isConfirmed).toBe(true));

    const finalBalance = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(finalBalance?.available).toBe(1); // 3 − 2
  });

  // REGREG-6 ── Manager: retry after failed approve ─────────────────────────

  it("REGREG-6 [guard: mutation.reset() recovery] — manager can retry approval after HCM rejection", async () => {
    // Guards the recovery path: isRolledBack is not a permanent terminal state.
    // After calling reset() and retrying with working HCM, approval succeeds.
    // REGRESSION SIGNAL: second approve call has no effect (mutation stays in error state).

    // First approve attempt: POST /api/hcm/balance returns 409 once.
    server.use(
      http.post("/api/hcm/balance", () =>
        HttpResponse.json(
          { message: "Transient HCM error", code: "insufficient_balance", currentBalance: 10 },
          { status: 409 }
        )
      )
    );

    resetToFullSeedWithRequests();

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useApproveRequest(), { wrapper });

    // First attempt fails.
    act(() => {
      result.current.approve(makeRequest());
    });

    await waitFor(() => expect(result.current.isRolledBack).toBe(true), { timeout: 5000 });
    expect(result.current.isApproved).toBe(false);

    // Remove the 409 override — default handler now succeeds.
    server.resetHandlers();

    // Reset mutation state, then retry.
    act(() => {
      result.current.reset();
    });

    act(() => {
      result.current.approve(makeRequest());
    });

    await waitFor(() => expect(result.current.isApproved).toBe(true), { timeout: 5000 });
    expect(result.current.isRolledBack).toBe(false);

    // Balance finalized: 10 − 3 = 7.
    const finalBalance = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-1"), L("loc-us"))
    );
    expect(finalBalance?.available).toBe(7);
  });
});
