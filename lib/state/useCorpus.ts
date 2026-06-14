/**
 * Corpus hydration hook.
 *
 * Fetches the full `GET /api/hcm/balances` batch once per session (staleTime = 5 min).
 * After each successful fetch the effect propagates each cell into its individual
 * `["balance", employeeId, locationId]` cache entry — but only when:
 *
 *   1. The incoming version is strictly newer than what is cached (version-gated).
 *   2. The cell is NOT currently locked by an in-flight optimistic write.
 *
 * Rule 2 prevents a slow corpus refetch from overwriting an optimistic decrement
 * that the user just submitted. The lock is set by `useSubmitRequest.onMutate`
 * and cleared by `useSubmitRequest.onSettled`.
 */
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAllBalances } from "@/lib/hcm/client";
import { balanceQueryKey, balanceCorpusQueryKey } from "@/lib/types";
import type { BalanceCell } from "@/lib/types";
import { getPendingWrites } from "./pending";

/** Corpus is re-fetched at most once per 5 minutes; individual cells use 30 s staleTime. */
const CORPUS_STALE_MS = 5 * 60_000;

export function useCorpus() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: balanceCorpusQueryKey(),
    queryFn: getAllBalances,
    staleTime: CORPUS_STALE_MS,
  });

  useEffect(() => {
    if (!query.data) return;

    const pendingWrites = getPendingWrites(queryClient);

    for (const cell of query.data.cells) {
      const cellKey = `${cell.employeeId}:${cell.locationId}`;

      // Skip cells with an in-flight optimistic write to protect the pending delta.
      if (pendingWrites.has(cellKey)) continue;

      const cacheKey = balanceQueryKey(cell.employeeId, cell.locationId);
      const cached = queryClient.getQueryData<BalanceCell>(cacheKey);

      // Version-gated update: only apply if incoming is strictly newer.
      if (!cached || cell.version > cached.version) {
        queryClient.setQueryData(cacheKey, cell);
      }
    }
  }, [query.data, queryClient]);

  return query;
}
