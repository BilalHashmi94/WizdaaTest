# ADR 000 — Technology Stack

**Status**: Accepted  
**Date**: 2026-06-14  
**Module**: 0 (Scaffold)

---

## Context

We are building the ExampleHR Time-Off frontend. The defining challenges are:

1. A remote system (HCM) owns the balance data and can mutate it at any time.
2. Optimistic UI is required for employee experience, but the "success" response is untrustworthy.
3. A late-arriving contradiction must be recoverable, not silently swallowed.
4. Two personas with different consistency requirements (Employee vs Manager) share the same data layer.

These constraints drive every stack choice below.

---

## Decisions

### 1. Next.js 15 App Router + TypeScript (strict)

**Chosen because:**

- App Router colocates server components, client components, and API route handlers in one repo — the mock HCM (`app/api/hcm/`) lives alongside the UI without a separate server process.
- Strict TypeScript (`noEmit`, `strict: true`) turns the domain model into a compile-time enforcer. Branded types (`EmployeeId`, `LocationId`) prevent mixing IDs at compile time rather than at runtime.
- Server Components enable initial data hydration without a client-side loading spinner on cold load (leveraged in later modules).

**Alternatives considered:**

| Alternative          | Reason rejected                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js Pages Router | Lacks layout-level Server Components; would need more client-side waterfall fetching. App Router is the current recommended default.                    |
| Vite + React SPA     | No native route handler support for the mock HCM; would require a separate Express server and two `npm run` processes for development.                  |
| Remix                | Strong data conventions but smaller ecosystem for the addons we need (Storybook/Next.js integration is first-class; Remix/Storybook is less supported). |

---

### 2. TanStack Query v5 for server state

**Chosen because:**

- `queryKey` hierarchy `["balance", employeeId, locationId]` enables surgical per-cell invalidation after a write — no global cache bust needed.
- Built-in optimistic update + rollback (`onMutate` / `onError` / `onSettled`) maps exactly to the "apply delta → verify → rollback on contradiction" pattern described in `CLAUDE.md`.
- `staleTime` and `gcTime` are first-class config; the expensive corpus endpoint is naturally modeled as a separate query key with a long `staleTime`.
- `useMutation`'s `isPending` flag makes it trivial to block a second submit while the first is in-flight (preventing double-spend).

**Alternatives considered:**

| Alternative                     | Reason rejected                                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SWR                             | No first-class optimistic mutation rollback; invalidation is less granular (no per-key targeting). Would require manual implementation of the verify-then-finalize pattern. |
| Redux Toolkit Query (RTK Query) | Equivalent power but heavier boilerplate and a larger bundle. The Redux `slice` model adds indirection for a project where the only global state is server data.            |
| Apollo Client                   | Designed for GraphQL; the HCM API is REST. Force-fitting REST into Apollo requires custom link chains with no benefit.                                                      |
| Plain `fetch` + `useState`      | No deduplication, no cache, no background refetch, no optimistic rollback — would require re-implementing all of TanStack Query's core.                                     |

**Client state (lightweight):**  
React Context for UI-only ephemeral state (modal visibility, form draft). No Zustand in Module 0. If a cross-component client-state need with complex update logic emerges in a later module, Zustand will be evaluated and justified in a new ADR.

---

### 3. MSW v2 for API mocking

**Chosen because:**

- The same handler code (`mocks/handlers.ts`) is reused in Vitest (via `setupServer`) and Storybook (via `setupWorker`) — one source of truth for mock behaviour.
- Failure modes (silent-wrong, latency, insufficient-balance) are controlled by flags on `mocks/hcmStore.ts`, making them deterministically triggerable in tests without timing tricks.
- MSW intercepts at the `fetch` level, so the typed HCM client (`lib/hcm/client.ts`) runs unchanged in tests — no mocking of the client itself.

**Alternatives considered:**

| Alternative                         | Reason rejected                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `jest.mock` / `vi.mock` for `fetch` | Bypasses the real client code; changes to error normalization in `lib/hcm/client.ts` would not be caught by tests.       |
| nock                                | Node-only; can't be reused in Storybook.                                                                                 |
| Separate test Express server        | Two processes, harder to share state with the Storybook Vitest context, and the deterministic seed becomes more fragile. |

---

### 4. Vitest + React Testing Library

**Chosen because:**

- Vitest is native ESM, integrates with Vite/Rollup config, and runs significantly faster than Jest on this stack.
- React Testing Library enforces testing user-visible behaviour rather than implementation details, which aligns with the invariant-based testing strategy.
- Vitest's `vi.useFakeTimers()` makes fake-clock control seamless — no `jest-fake-timers` adapter needed.

**Alternatives considered:**

| Alternative                  | Reason rejected                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Jest                         | CJS-first; requires heavier transform config to handle ESM dependencies (MSW v2, TanStack Query v5). Slower startup.  |
| Playwright component testing | Starts a real browser per test — too heavy for unit/component tests. Appropriate for E2E (out of scope for Module 0). |

---

### 5. Storybook 8 + `@storybook/nextjs`

**Chosen because:**

- `@storybook/nextjs` renders stories in a Next.js-compatible environment without ejecting or duplicating webpack config.
- `@storybook/addon-interactions` provides `play()` functions for automated UI-level tests that run in CI via `test-storybook`.
- `msw-storybook-addon` wires the same MSW handlers into Storybook without a separate server — stories can declare their failure scenario via `parameters.msw.handlers`.

**Alternatives considered:**

| Alternative              | Reason rejected                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Storybook 7              | Missing stable `@storybook/test` helpers; interaction tests require more boilerplate.    |
| Chromatic visual testing | Adds cost; visual regression is out of scope for Module 0. Will be evaluated separately. |
