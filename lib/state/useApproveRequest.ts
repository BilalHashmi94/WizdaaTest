/**
 * Manager approve flow — pessimistic with post-approval verification.
 *
 * Each approve() call:
 *   1. Reads the authoritative live balance (revalidation at moment of click).
 *   2. Guards against insufficient balance — throws BlockedByBalanceError; no write fires.
 *   3. Applies an optimistic balance decrement so the UI shows instant feedback.
 *   4. Writes the balance decrement via POST /api/hcm/balance with OCC (live version).
 *   5. Verifies via GET — detects silent-wrong (version did not advance).
 *   6. Marks the request as approved via POST /api/hcm/requests/:id/approve.
 *   7. Rolls back the optimistic decrement on any failure.
 *
 * The revalidation in step 1 is the moment-of-approval guarantee:
 * the live balance is checked even if the manager already saw it when opening the request.
 */
import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getBalance,
  writeBalance,
  approveRequestStatus,
  HCMError,
  BlockedByBalanceError,
} from "@/lib/hcm/client";
import type { BalanceCell, TimeOffRequest } from "@/lib/types";
import { balanceQueryKey, requestsQueryKey } from "@/lib/types";
import { addPendingWrite, removePendingWrite } from "./pending";

type ApproveVars = { request: TimeOffRequest };
type ApproveContext = { previous: BalanceCell | undefined };

export function useApproveRequest() {
  const queryClient = useQueryClient();

  const mutation = useMutation<
    BalanceCell,
    BlockedByBalanceError | HCMError | Error,
    ApproveVars,
    ApproveContext
  >({
    mutationFn: async ({ request }) => {
      // Step 1 — revalidate live balance at the moment the manager clicks Approve
      const liveBalance = await getBalance(request.employeeId, request.locationId);

      // Step 2 — guard: block if balance is insufficient right now
      if (liveBalance.available < request.days) {
        throw new BlockedByBalanceError(liveBalance.available, request.days, liveBalance);
      }

      // Step 3 — write decrement with OCC against the live version we just read
      await writeBalance({
        employeeId: request.employeeId,
        locationId: request.locationId,
        days: request.days,
        clientRequestId: crypto.randomUUID(),
        expectedVersion: liveBalance.version,
      });

      // Step 4 — verify: a 200 can be wrong (silent-wrong mode)
      const verified = await getBalance(request.employeeId, request.locationId);
      if (verified.version <= liveBalance.version) {
        throw new HCMError(
          "unknown",
          200,
          "Write acknowledged but not applied — balance version did not advance"
        );
      }

      // Step 5 — mark request approved in the request store
      await approveRequestStatus(request.id);

      return verified;
    },

    onMutate: async ({ request }) => {
      const key = balanceQueryKey(request.employeeId, request.locationId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<BalanceCell>(key);
      if (previous) {
        queryClient.setQueryData<BalanceCell>(key, {
          ...previous,
          available: previous.available - request.days,
        });
      }
      addPendingWrite(queryClient, `${request.employeeId}:${request.locationId}`);
      return { previous };
    },

    onSuccess: (verified, { request }) => {
      queryClient.setQueryData(balanceQueryKey(request.employeeId, request.locationId), verified);
      void queryClient.invalidateQueries({ queryKey: requestsQueryKey() });
    },

    onError: (_error, { request }, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(
          balanceQueryKey(request.employeeId, request.locationId),
          context.previous
        );
      }
    },

    onSettled: (_data, _error, { request }) => {
      removePendingWrite(queryClient, `${request.employeeId}:${request.locationId}`);
      void queryClient.invalidateQueries({
        queryKey: balanceQueryKey(request.employeeId, request.locationId),
      });
    },
  });

  const approve = useCallback(
    (request: TimeOffRequest) => mutation.mutate({ request }),
    [mutation]
  );

  return {
    approve,
    isApproving: mutation.isPending,
    isApproved: mutation.isSuccess,
    isRolledBack: mutation.isError && !(mutation.error instanceof BlockedByBalanceError),
    isBlocked: mutation.isError && mutation.error instanceof BlockedByBalanceError,
    blockedAvailable:
      mutation.error instanceof BlockedByBalanceError ? mutation.error.available : undefined,
    error: mutation.error,
    reset: mutation.reset,
  };
}
