import { useQuery } from "@tanstack/react-query";
import { getBalance } from "@/lib/hcm/client";
import type { EmployeeId, LocationId } from "@/lib/types";
import { balanceQueryKey } from "@/lib/types";
import { isCellStale } from "./staleness";

/**
 * Per-cell balance query hook.
 *
 * Adds an `isStale` field computed from `cell.asOf` at render time so that
 * components can surface a "data may be outdated" indicator without a separate
 * subscription. Because `isStale` is computed at render time (not on a timer),
 * it updates whenever the component re-renders — either from a refetch or from
 * parent state changes.
 */
export function useBalance(employeeId: EmployeeId, locationId: LocationId) {
  const query = useQuery({
    queryKey: balanceQueryKey(employeeId, locationId),
    queryFn: () => getBalance(employeeId, locationId),
  });

  return {
    ...query,
    isStale: query.data ? isCellStale(query.data) : false,
  };
}
