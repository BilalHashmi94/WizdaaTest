import { QueryClient } from "@tanstack/react-query";

/**
 * Shared QueryClient factory.
 * Called once per app (layout) and once per test (to get a fresh instance).
 *
 * staleTime: 30 s — balances are unlikely to change within this window under normal load,
 *   so we avoid hammering HCM on every focus event. Per-cell refetch on mutation overrides this.
 *
 * gcTime: 5 min — keep unused cache alive long enough that a tab-switch doesn't re-fetch
 *   the expensive corpus, but short enough to free memory on a long session.
 *
 * retry: 1 — HCM is authoritative; if it fails twice it is likely a real error, not a fluke.
 *   Retrying more would only delay surfacing the contradiction to the user.
 */
export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}
