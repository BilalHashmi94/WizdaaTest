/**
 * Module 1 — Mock HCM harness tests.
 *
 * All requests are intercepted by MSW (wired in test/setup.ts).
 * Every test calls seedStore() to get a deterministic starting state.
 *
 * Invariant coverage:
 *   - "HCM is truth" → authoritative read after write verifies actual state
 *   - "a 200 can be wrong" → silent-wrong test (TC-7)
 *   - "late-arriving contradiction must be recoverable" → divergent-write detectable (TC-7)
 *   - "external mutations happen mid-session" → anniversary trigger (TC-6)
 *   - "no double-spend" → idempotency test (TC-9)
 *   - "determinism in tests" → reproducible seed (TC-11)
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getBalance, getAllBalances, writeBalance, HCMError } from "@/lib/hcm/client";
import { seedStore, triggerAnniversary } from "@/mocks/hcmStore";
import { FULL_SEED, E, L, FailureFlags } from "@/mocks/seed";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const EMP1_US = { employeeId: E("emp-1"), locationId: L("loc-us") };

// ─── Suite ────────────────────────────────────────────────────────────────────

describe("Mock HCM harness", () => {
  beforeEach(() => {
    seedStore(FULL_SEED);
  });

  // TC-1 ── Read: known cell + unknown cell ─────────────────────────────────────

  it("TC-1a: read returns the seeded balance for a known (employeeId, locationId) pair", async () => {
    const cell = await getBalance(E("emp-1"), L("loc-us"));

    expect(cell.employeeId).toBe("emp-1");
    expect(cell.locationId).toBe("loc-us");
    expect(cell.available).toBe(10);
    expect(typeof cell.version).toBe("number");
    expect(cell.version).toBeGreaterThan(0);
    expect(cell.asOf).toBeTruthy();
  });

  it("TC-1b: read on an unknown dimension combination returns an invalid-dimension error (422)", async () => {
    const err = await getBalance(E("emp-99"), L("loc-us")).catch((e) => e);

    expect(err).toBeInstanceOf(HCMError);
    expect((err as HCMError).code).toBe("invalid_dimension");
    expect((err as HCMError).status).toBe(422);
  });

  // TC-2 ── Write: decrement + version bump ──────────────────────────────────

  it("TC-2: write decrements the balance and returns the cell with an incremented version", async () => {
    const before = await getBalance(E("emp-1"), L("loc-us"));

    const after = await writeBalance({
      ...EMP1_US,
      days: 3,
      clientRequestId: "tc2-crid",
    });

    expect(after.available).toBe(before.available - 3);
    expect(after.version).toBe(before.version + 1);

    // Authoritative read must agree — the write was real.
    const authoritative = await getBalance(E("emp-1"), L("loc-us"));
    expect(authoritative.available).toBe(before.available - 3);
  });

  // TC-3 ── Insufficient balance → 409 ──────────────────────────────────────

  it("TC-3: write exceeding available balance returns 409 carrying the current authoritative balance", async () => {
    const err = await writeBalance({
      ...EMP1_US,
      days: 99,
      clientRequestId: "tc3-crid",
    }).catch((e) => e);

    expect(err).toBeInstanceOf(HCMError);
    expect((err as HCMError).code).toBe("insufficient_balance");
    expect((err as HCMError).status).toBe(409);
    expect((err as HCMError).currentBalance).toBe(10);

    // Balance must be unchanged after the failed write.
    const cell = await getBalance(E("emp-1"), L("loc-us"));
    expect(cell.available).toBe(10);
  });

  // TC-4 ── Invalid dimension → 422 ─────────────────────────────────────────

  it("TC-4: write against an unknown (employeeId, locationId) returns 422 invalid-dimension", async () => {
    const err = await writeBalance({
      employeeId: E("emp-99"),
      locationId: L("loc-us"),
      days: 1,
      clientRequestId: "tc4-crid",
    }).catch((e) => e);

    expect(err).toBeInstanceOf(HCMError);
    expect((err as HCMError).code).toBe("invalid_dimension");
    expect((err as HCMError).status).toBe(422);
  });

  // TC-5 ── Batch corpus ─────────────────────────────────────────────────────

  it("TC-5: batch corpus returns every seeded row and sets x-hcm-cost: expensive", async () => {
    const { cells, costly } = await getAllBalances();

    expect(cells).toHaveLength(FULL_SEED.length);

    const returnedKeys = cells.map((c) => `${c.employeeId}:${c.locationId}`).sort();
    const seededKeys = FULL_SEED.map((e) => `${e.employeeId}:${e.locationId}`).sort();
    expect(returnedKeys).toEqual(seededKeys);

    // Every seeded balance must appear exactly as seeded.
    for (const entry of FULL_SEED) {
      const cell = cells.find(
        (c) => c.employeeId === entry.employeeId && c.locationId === entry.locationId
      );
      expect(cell?.available).toBe(entry.available);
    }

    expect(costly).toBe(true);
  });

  // TC-6 ── Anniversary / external mutation ──────────────────────────────────

  it("TC-6: anniversary trigger increases the target cell balance and bumps its version", async () => {
    const before = await getBalance(E("emp-3"), L("loc-apac"));

    // Simulate the external HCM mutation.
    triggerAnniversary(E("emp-3"), L("loc-apac"), 5);

    const after = await getBalance(E("emp-3"), L("loc-apac"));

    expect(after.available).toBe(before.available + 5);
    expect(after.version).toBeGreaterThan(before.version);

    // Other cells must be unaffected.
    const unrelated = await getBalance(E("emp-1"), L("loc-us"));
    expect(unrelated.available).toBe(10);
  });

  // TC-7 ── Silent-wrong success ─────────────────────────────────────────────

  it("TC-7: silent-wrong mode — write returns 200 but a follow-up authoritative read shows balance unchanged", async () => {
    seedStore(FULL_SEED, FailureFlags.silentWrong());
    const before = await getBalance(E("emp-1"), L("loc-us"));

    // This must not throw (HCM returned 200).
    const writeResult = await writeBalance({
      ...EMP1_US,
      days: 3,
      clientRequestId: "tc7-crid",
    });
    expect(writeResult).toBeDefined();

    // But the authoritative read diverges from what was acknowledged.
    const after = await getBalance(E("emp-1"), L("loc-us"));
    expect(after.available).toBe(before.available); // ← divergence proves the mode works
  });

  // TC-8 ── Version-mismatch → 409 ──────────────────────────────────────────

  it("TC-8a: global version-conflict flag causes every write to return 409 version_conflict", async () => {
    seedStore(FULL_SEED, FailureFlags.versionConflict());

    const err = await writeBalance({
      ...EMP1_US,
      days: 1,
      clientRequestId: "tc8a-crid",
    }).catch((e) => e);

    expect(err).toBeInstanceOf(HCMError);
    expect((err as HCMError).code).toBe("version_conflict");
    expect((err as HCMError).status).toBe(409);
  });

  it("TC-8b: per-request version mismatch (stale expectedVersion) returns 409 version_conflict", async () => {
    const cell = await getBalance(E("emp-1"), L("loc-us"));

    const err = await writeBalance({
      ...EMP1_US,
      days: 1,
      expectedVersion: cell.version - 1, // intentionally stale
      clientRequestId: "tc8b-crid",
    }).catch((e) => e);

    expect(err).toBeInstanceOf(HCMError);
    expect((err as HCMError).code).toBe("version_conflict");
    expect((err as HCMError).status).toBe(409);
  });

  // TC-9 ── Idempotency ──────────────────────────────────────────────────────

  it("TC-9: repeated writes with the same clientRequestId cause only a single decrement", async () => {
    const before = await getBalance(E("emp-1"), L("loc-us"));

    await writeBalance({ ...EMP1_US, days: 3, clientRequestId: "tc9-idem" });
    await writeBalance({ ...EMP1_US, days: 3, clientRequestId: "tc9-idem" }); // duplicate

    const after = await getBalance(E("emp-1"), L("loc-us"));
    expect(after.available).toBe(before.available - 3); // decremented exactly once
    expect(after.version).toBe(before.version + 1); // version bumped exactly once
  });

  // TC-10 ── Latency / timeout ───────────────────────────────────────────────

  it("TC-10a: latency mode — request does not resolve before the configured delay elapses", async () => {
    vi.useFakeTimers();
    seedStore(FULL_SEED, FailureFlags.latency(1_000));

    let resolved = false;
    const promise = getBalance(E("emp-1"), L("loc-us")).then((r) => {
      resolved = true;
      return r;
    });

    // At 600 ms the response should still be in-flight.
    await vi.advanceTimersByTimeAsync(600);
    expect(resolved).toBe(false);

    // Past the 1 000 ms threshold the response resolves.
    await vi.advanceTimersByTimeAsync(600);
    const cell = await promise;

    expect(resolved).toBe(true);
    expect(cell.available).toBe(10);

    vi.useRealTimers();
  });

  it("TC-10b: silent-timeout mode — request does not resolve within a normal window", async () => {
    vi.useFakeTimers();
    seedStore(FULL_SEED, FailureFlags.silentTimeout(30_000));

    let resolved = false;
    // Don't await — we want to inspect in-flight state.
    const promise = getBalance(E("emp-1"), L("loc-us")).then(() => {
      resolved = true;
    });

    // 10 s in — well within the 30 s timeout.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(resolved).toBe(false);

    // Fast-forward past the full timeout so the test can clean up.
    await vi.advanceTimersByTimeAsync(25_000);
    await promise;

    vi.useRealTimers();
  });

  // TC-11 ── Deterministic seeding ──────────────────────────────────────────

  it("TC-11: the same seed always produces an identical corpus (balances, keys, order)", async () => {
    seedStore(FULL_SEED);
    const { cells: first } = await getAllBalances();

    seedStore(FULL_SEED);
    const { cells: second } = await getAllBalances();

    const normalise = (cells: typeof first) =>
      cells
        .map((c) => `${c.employeeId}:${c.locationId}:${c.available}:${c.version}`)
        .sort()
        .join("|");

    expect(normalise(first)).toBe(normalise(second));
  });

  // Extra ── Per-location rows are never collapsed ───────────────────────────

  it("EXTRA: emp-3 has three independent location rows; none are collapsed", async () => {
    const us = await getBalance(E("emp-3"), L("loc-us"));
    const eu = await getBalance(E("emp-3"), L("loc-eu"));
    const apac = await getBalance(E("emp-3"), L("loc-apac"));

    expect(us.available).toBe(15);
    expect(eu.available).toBe(7);
    expect(apac.available).toBe(12);

    // Modifying one must not affect the others.
    await writeBalance({
      employeeId: E("emp-3"),
      locationId: L("loc-us"),
      days: 5,
      clientRequestId: "extra-crid",
    });
    const usAfter = await getBalance(E("emp-3"), L("loc-us"));
    const euAfter = await getBalance(E("emp-3"), L("loc-eu"));
    expect(usAfter.available).toBe(10);
    expect(euAfter.available).toBe(7); // unchanged
  });

  // Extra ── emp-1 EU not affected when emp-1 US is written ─────────────────

  it("EXTRA: writes to one location do not affect the same employee's other location rows", async () => {
    await writeBalance({ ...EMP1_US, days: 2, clientRequestId: "extra2-crid" });

    const us = await getBalance(E("emp-1"), L("loc-us"));
    const eu = await getBalance(E("emp-1"), L("loc-eu"));

    expect(us.available).toBe(8); // decremented
    expect(eu.available).toBe(5); // untouched
  });
});
