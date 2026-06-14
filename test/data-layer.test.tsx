/**
 * Module 2 — Data & State Layer integration tests.
 *
 * All requests go through MSW (wired in test/setup.ts).
 * Each test creates a fresh QueryClient so cache cannot bleed between cases.
 *
 * Invariant coverage:
 *   DL-1  corpus hydration populates per-cell caches
 *   DL-2  optimistic write applies decrement before mutation settles
 *   DL-3  successful write → verify finalizes → isConfirmed
 *   DL-4  insufficient-balance rejection → rollback
 *   DL-5  version-conflict rejection → rollback
 *   DL-6  silent-wrong → verify detects → rollback
 *   DL-7  anniversary mid-write → final state composes both
 *   DL-8  corpus reconciliation skips cells with pending writes
 *   DL-9  staleness: asOf threshold + version-gap detection (pure-function coverage)
 *   DL-10 two queued writes → serialized, no double-spend
 *   DL-11 timeout → clearly pending (isPending=true), not falsely confirmed
 *   DL-12 idempotent retry → exactly one decrement (balance invariant)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

import { seedStore, triggerAnniversary } from "@/mocks/hcmStore";
import { FULL_SEED, E, L, FailureFlags } from "@/mocks/seed";
import { balanceQueryKey, balanceCorpusQueryKey } from "@/lib/types";
import type { BalanceCell } from "@/lib/types";

import { useCorpus } from "@/lib/state/useCorpus";
import { useSubmitRequest } from "@/lib/state/useSubmitRequest";
import {
  reconcileCell,
  isCellStale,
  hasVersionGap,
  addPendingWrite,
  removePendingWrite,
} from "@/lib/state";

// ─── Shared fixture ───────────────────────────────────────────────────────────

const CELL10: BalanceCell = {
  employeeId: E("emp-1"),
  locationId: L("loc-us"),
  available: 10,
  asOf: new Date(0).toISOString(),
  version: 1,
};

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

// ─── Suite ────────────────────────────────────────────────────────────────────

describe("Data Layer", () => {
  beforeEach(() => {
    seedStore(FULL_SEED);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // DL-1 ── Corpus hydration ─────────────────────────────────────────────────

  it("DL-1: corpus hydration populates individual per-cell caches", async () => {
    const { queryClient, wrapper } = makeWrapper();

    const { result } = renderHook(() => useCorpus(), { wrapper });

    // Corpus handler has a 300ms base delay — wait past it.
    await waitFor(
      () => {
        expect(result.current.isSuccess).toBe(true);
        const cell = queryClient.getQueryData<BalanceCell>(
          balanceQueryKey(E("emp-1"), L("loc-us"))
        );
        expect(cell?.available).toBe(10);
      },
      { timeout: 2000 }
    );

    // All 7 seeded cells should be in the cache.
    const emp3apac = queryClient.getQueryData<BalanceCell>(
      balanceQueryKey(E("emp-3"), L("loc-apac"))
    );
    expect(emp3apac?.available).toBe(12);
  });

  // DL-2 ── Optimistic write ─────────────────────────────────────────────────

  it("DL-2: optimistic decrement is applied before the mutation settles", async () => {
    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    // Subscribe to the query cache to capture the first intermediate value that
    // differs from the original 10. This fires when onMutate applies the decrement,
    // before the write + verify round-trip completes.
    let optimisticSnapshot: number | undefined;
    const unsub = queryClient.getQueryCache().subscribe(() => {
      const v = queryClient.getQueryData<BalanceCell>(
        balanceQueryKey(E("emp-1"), L("loc-us"))
      )?.available;
      if (v !== undefined && v !== CELL10.available && optimisticSnapshot === undefined) {
        optimisticSnapshot = v;
      }
    });

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    // Fire and forget — we observe via the subscription.
    act(() => {
      void result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 3,
        clientRequestId: "dl2-crid",
      });
    });

    // Wait for confirmation so the test cleans up fully.
    await waitFor(() => {
      expect(result.current.isConfirmed).toBe(true);
    });
    unsub();

    // The optimistic value (10 − 3 = 7) must have been present in the cache
    // at some point during the mutation lifecycle.
    expect(optimisticSnapshot).toBe(7);
    expect(
      queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")))?.available
    ).toBe(7);
  });

  // DL-3 ── Successful write finalizes ──────────────────────────────────────

  it("DL-3: successful write → verify read finalizes → isConfirmed with authoritative balance", async () => {
    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 3,
        clientRequestId: "dl3-crid",
      });
    });

    await waitFor(() => {
      expect(result.current.isConfirmed).toBe(true);
    });

    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(7);
    expect(cached?.version).toBeGreaterThan(CELL10.version);
  });

  // DL-4 ── Insufficient balance → rollback ─────────────────────────────────

  it("DL-4: insufficient-balance rejection → cache rolls back to original value", async () => {
    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await result.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 99,
          clientRequestId: "dl4-crid",
        })
        .catch(() => undefined);
    });

    await waitFor(() => {
      expect(result.current.isRolledBack).toBe(true);
    });

    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(10);
  });

  // DL-5 ── Version conflict → rollback ─────────────────────────────────────

  it("DL-5: version-conflict 409 → cache rolls back and isRolledBack is set", async () => {
    seedStore(FULL_SEED, FailureFlags.versionConflict());
    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await result.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 3,
          clientRequestId: "dl5-crid",
        })
        .catch(() => undefined);
    });

    await waitFor(() => {
      expect(result.current.isRolledBack).toBe(true);
    });

    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(10);
  });

  // DL-6 ── Silent-wrong → verify detects → rollback ────────────────────────

  it("DL-6: silent-wrong (200 but no mutation) → verify detects version unchanged → rollback", async () => {
    seedStore(FULL_SEED, FailureFlags.silentWrong());
    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    await act(async () => {
      await result.current
        .submit({
          employeeId: E("emp-1"),
          locationId: L("loc-us"),
          days: 3,
          clientRequestId: "dl6-crid",
        })
        .catch(() => undefined);
    });

    await waitFor(() => {
      expect(result.current.isRolledBack).toBe(true);
    });

    const cached = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(cached?.available).toBe(10);
  });

  // DL-7 ── Anniversary mid-write composes ──────────────────────────────────

  it("DL-7: anniversary applied mid-flight — final balance composes external bonus and pending delta", async () => {
    vi.useFakeTimers();
    seedStore(FULL_SEED, FailureFlags.latency(1_000));

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    let submitPromise: Promise<BalanceCell>;
    await act(async () => {
      submitPromise = result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 3,
        clientRequestId: "dl7-crid",
      });
    });

    // At 500ms the POST is still in-flight; trigger anniversary on the server.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    triggerAnniversary(E("emp-1"), L("loc-us"), 5);

    // Advance past write POST (1 000 ms) + verify GET (1 000 ms).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    await act(async () => {
      await submitPromise!;
    });

    const final = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    // 10 (initial) + 5 (anniversary) − 3 (write) = 12
    expect(final?.available).toBe(12);
    expect(result.current.isConfirmed).toBe(true);
  });

  // DL-8 ── Corpus reconciliation skips locked cell ─────────────────────────

  it("DL-8: corpus update skips cells with a pending write but applies to others", async () => {
    const { queryClient, wrapper } = makeWrapper();

    const emp1us: BalanceCell = { ...CELL10 };
    const emp1eu: BalanceCell = {
      employeeId: E("emp-1"),
      locationId: L("loc-eu"),
      available: 5,
      asOf: new Date(0).toISOString(),
      version: 1,
    };
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), emp1us);
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-eu")), emp1eu);

    // Render useCorpus so its useEffect is active and can process cache changes.
    renderHook(() => useCorpus(), { wrapper });

    // Simulate an in-flight write for emp-1/loc-us: lock + apply optimistic decrement.
    addPendingWrite(queryClient, "emp-1:loc-us");
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), {
      ...emp1us,
      available: 7,
    });

    // Corpus arrives: emp-1/loc-us has old value (v1), emp-1/loc-eu has new value (v2).
    const updatedEu: BalanceCell = { ...emp1eu, available: 10, version: 2 };
    act(() => {
      queryClient.setQueryData(balanceCorpusQueryKey(), {
        cells: [
          { ...emp1us, available: 10, version: 1 }, // same version — also locked
          updatedEu,
        ],
        costly: false,
      });
    });

    // emp-1/loc-eu: useEffect propagates the new corpus value (v2 > v1, no lock).
    await waitFor(() => {
      expect(
        queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-eu")))?.available
      ).toBe(10);
    });

    // emp-1/loc-us: optimistic value preserved (cell is locked, incoming version not newer).
    expect(
      queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")))?.available
    ).toBe(7);

    removePendingWrite(queryClient, "emp-1:loc-us");
  });

  // DL-9 ── Staleness detection (pure-function) ─────────────────────────────

  it("DL-9: staleness via asOf threshold and version-gap — pure-function coverage", () => {
    // asOf threshold
    const cell: BalanceCell = {
      ...CELL10,
      asOf: new Date(0).toISOString(), // epoch
    };
    expect(isCellStale(cell, 0)).toBe(false); // age = 0 ms
    expect(isCellStale(cell, 30_001)).toBe(true); // age > 30 s
    expect(isCellStale(cell, 30_000)).toBe(false); // exact threshold — not yet stale

    // version-gap
    const cached: BalanceCell = { ...cell, version: 1 };
    const gapTwo: BalanceCell = { ...cell, version: 3 }; // gap = 2 → stale
    const gapOne: BalanceCell = { ...cell, version: 2 }; // gap = 1 → not stale

    expect(hasVersionGap(cached, gapTwo)).toBe(true);
    expect(hasVersionGap(cached, gapOne)).toBe(false);

    // reconcileCell: version-gated
    const { cell: accepted, isStale: flagged } = reconcileCell(cached, gapTwo);
    expect(accepted.version).toBe(3);
    expect(flagged).toBe(true);

    // incoming older than cached → discard incoming
    const olderCached: BalanceCell = { ...cell, version: 5 };
    const { cell: kept } = reconcileCell(olderCached, gapTwo);
    expect(kept.version).toBe(5);

    // no cached → accept incoming
    const { cell: fresh } = reconcileCell(undefined, gapTwo);
    expect(fresh.version).toBe(3);
  });

  // DL-10 ── Two queued writes ───────────────────────────────────────────────

  it("DL-10: two writes to the same cell are serialized — no double-spend, both applied", async () => {
    vi.useFakeTimers();
    seedStore(FULL_SEED, FailureFlags.latency(500));

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    let p1: Promise<BalanceCell>, p2: Promise<BalanceCell>;

    // Submit both writes back-to-back; the queue serializes them.
    await act(async () => {
      p1 = result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 3,
        clientRequestId: "dl10-w1",
      });
    });
    await act(async () => {
      p2 = result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 2,
        clientRequestId: "dl10-w2",
      });
    });

    // Each write is ~1 000 ms (500 ms POST + 500 ms verify GET).
    // With onSettled invalidation also delayed, allow 5 s total.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    await p1!.catch(() => undefined);
    await p2!.catch(() => undefined);

    const final = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(final?.available).toBe(5); // 10 − 3 − 2
  });

  // DL-11 ── Silent timeout → pending, not falsely confirmed ────────────────

  it("DL-11: mutation stays isPending during timeout window — not falsely marked confirmed", async () => {
    vi.useFakeTimers();
    // Use a 2 s "timeout" so the test stays fast with fake timers.
    seedStore(FULL_SEED, FailureFlags.silentTimeout(2_000));

    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    let submitPromise: Promise<BalanceCell>;
    await act(async () => {
      submitPromise = result.current.submit({
        employeeId: E("emp-1"),
        locationId: L("loc-us"),
        days: 3,
        clientRequestId: "dl11-crid",
      });
    });

    // At 1 s: POST hasn't resolved (2 s delay) — must still be pending.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current.isPending).toBe(true);
    expect(result.current.isConfirmed).toBe(false);

    // Advance past full write (2 s) + verify GET (2 s).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    await act(async () => {
      await submitPromise!;
    });

    expect(result.current.isConfirmed).toBe(true);
    const final = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(final?.available).toBe(7);
  });

  // DL-12 ── Idempotency ─────────────────────────────────────────────────────

  it("DL-12: retrying with the same clientRequestId causes exactly one decrement", async () => {
    const { queryClient, wrapper } = makeWrapper();
    queryClient.setQueryData(balanceQueryKey(E("emp-1"), L("loc-us")), CELL10);

    const { result } = renderHook(() => useSubmitRequest(), { wrapper });

    const params = {
      employeeId: E("emp-1"),
      locationId: L("loc-us"),
      days: 3,
      clientRequestId: "dl12-idem",
    };

    // First submit must confirm and decrement once.
    await act(async () => {
      await result.current.submit(params);
    });

    await waitFor(() => {
      expect(result.current.isConfirmed).toBe(true);
    });

    expect(
      queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")))?.available
    ).toBe(7);

    act(() => {
      result.current.reset();
    });

    // Retry with the same key — HCM deduplicates; balance must not change.
    await act(async () => {
      await result.current.submit(params).catch(() => undefined);
    });

    await waitFor(() => {
      const settled = result.current.isConfirmed || result.current.isRolledBack;
      expect(settled).toBe(true);
    });

    // Regardless of confirmed / rolled-back, balance must stay at 7.
    const final = queryClient.getQueryData<BalanceCell>(balanceQueryKey(E("emp-1"), L("loc-us")));
    expect(final?.available).toBe(7);
  });
});
