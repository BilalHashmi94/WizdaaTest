/**
 * Next.js instrumentation — runs once when the server process starts.
 *
 * Seeds the in-memory HCM and request stores with demo data so the dev server
 * is immediately usable without a separate setup step. Tests always call
 * `seedStore()` / `seedRequests()` in `beforeEach`, so this has no effect on
 * the test suite (tests run in Node.js but not the Next.js server runtime).
 */
export async function register() {
  // Only seed in the Node.js runtime (not Edge). Route handlers also run in
  // Node.js so they share the same module-level store singleton.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { seedStore } = await import("./mocks/hcmStore");
    const { seedRequests } = await import("./mocks/requestsStore");

    seedStore([
      { employeeId: "emp-1", locationId: "loc-us", available: 10 },
      { employeeId: "emp-1", locationId: "loc-eu", available: 5 },
      { employeeId: "emp-2", locationId: "loc-us", available: 8 },
      { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
      { employeeId: "emp-3", locationId: "loc-us", available: 15 },
      { employeeId: "emp-3", locationId: "loc-eu", available: 7 },
      { employeeId: "emp-3", locationId: "loc-apac", available: 12 },
    ]);

    seedRequests([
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
    ]);
  }
}
