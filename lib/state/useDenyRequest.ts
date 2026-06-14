import { useMutation, useQueryClient } from "@tanstack/react-query";
import { denyRequestStatus } from "@/lib/hcm/client";
import type { HCMError } from "@/lib/hcm/client";
import type { TimeOffRequest } from "@/lib/types";
import { requestsQueryKey } from "@/lib/types";

/**
 * Manager deny flow.
 *
 * Marks the request as denied and invalidates the request list.
 * Balance is NOT mutated — denial means the time-off is not taken.
 */
export function useDenyRequest() {
  const queryClient = useQueryClient();

  const mutation = useMutation<TimeOffRequest, HCMError | Error, { request: TimeOffRequest }>({
    mutationFn: ({ request }) => denyRequestStatus(request.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: requestsQueryKey() });
    },
  });

  return {
    deny: (request: TimeOffRequest) => mutation.mutate({ request }),
    isDenying: mutation.isPending,
    isDenied: mutation.isSuccess,
    error: mutation.error,
    reset: mutation.reset,
  };
}
