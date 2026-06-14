import { useQuery } from "@tanstack/react-query";
import { listRequests } from "@/lib/hcm/client";
import { requestsQueryKey } from "@/lib/types";

/**
 * Fetches the pending-requests list for the manager view.
 *
 * staleTime: 0 — the manager always needs the freshest list; a request approved
 * in another tab or by a colleague should surface immediately on next mount.
 */
export function useRequests() {
  return useQuery({
    queryKey: requestsQueryKey(),
    queryFn: listRequests,
    staleTime: 0,
  });
}
