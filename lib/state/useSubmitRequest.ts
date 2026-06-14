/**
 * Employee time-off request mutation hook.
 *
 * Flow for each submit():
 *   1. onMutate  — cancel any in-flight cell refetch; apply optimistic decrement;
 *                  lock the cell so corpus reconciler doesn't overwrite it.
 *   2. mutationFn — POST /api/hcm/balance (write) then GET /api/hcm/balance (verify).
 *                   Throws if verify shows the version did not advance (silent-wrong detection).
 *   3. onSuccess — store the authoritative verified cell in the cache.
 *   4. onError   — restore the pre-mutation snapshot (rollback).
 *   5. onSettled — unlock the cell; invalidate so a background refetch stays fresh.
 *
 * Write serialization:
 *   Calls to submit() for the SAME cell are chained via a per-cell Promise queue.
 *   The second write starts only after the first has fully settled (including verify +
 *   onSettled), and re-reads the fresh committed snapshot before mutating.
 *   This prevents double-spend and lost-update races when the user submits rapidly.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { writeBalance, getBalance, HCMError } from "@/lib/hcm/client";
import type { WriteBalanceParams } from "@/lib/hcm/client";
import type { BalanceCell } from "@/lib/types";
import { balanceQueryKey } from "@/lib/types";
import { addPendingWrite, removePendingWrite } from "./pending";

interface InternalVars extends WriteBalanceParams {
  /** Cache snapshot captured in onMutate — used for silent-wrong detection. */
  _snapshot: BalanceCell | undefined;
}

type MutationContext = { previous: BalanceCell | undefined };

export function useSubmitRequest() {
  const queryClient = useQueryClient();

  // Per-cell write queue: maps cellKey → the tail promise of the chain for that cell.
  const writeQueues = useRef<Map<string, Promise<unknown>>>(new Map());

  const mutation = useMutation<BalanceCell, HCMError | Error, InternalVars, MutationContext>({
    mutationFn: async ({
      employeeId,
      locationId,
      days,
      clientRequestId,
      expectedVersion,
      _snapshot,
    }) => {
      await writeBalance({ employeeId, locationId, days, clientRequestId, expectedVersion });

      // Always verify — HCM can acknowledge a write it did not apply (silent-wrong).
      const verified = await getBalance(employeeId, locationId);

      // Silent-wrong: the verified version did not advance past what we had before the write.
      if (_snapshot !== undefined && verified.version <= _snapshot.version) {
        throw new HCMError(
          "unknown",
          200,
          "Write acknowledged but not applied — balance diverged after write"
        );
      }

      // Return the authoritative verified cell regardless of what the write response claimed.
      return verified;
    },

    onMutate: async ({ employeeId, locationId, days }) => {
      const key = balanceQueryKey(employeeId, locationId);

      // Prevent stale background refetch from clobbering the optimistic value.
      await queryClient.cancelQueries({ queryKey: key });

      const previous = queryClient.getQueryData<BalanceCell>(key);

      if (previous) {
        queryClient.setQueryData<BalanceCell>(key, {
          ...previous,
          available: previous.available - days,
        });
      }

      // Lock this cell: corpus reconciler will skip it while the write is in-flight.
      addPendingWrite(queryClient, `${employeeId}:${locationId}`);

      return { previous };
    },

    onSuccess: (verified, { employeeId, locationId }) => {
      queryClient.setQueryData(balanceQueryKey(employeeId, locationId), verified);
    },

    onError: (_error, { employeeId, locationId }, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(balanceQueryKey(employeeId, locationId), context.previous);
      }
    },

    onSettled: (_data, _error, { employeeId, locationId }) => {
      removePendingWrite(queryClient, `${employeeId}:${locationId}`);
      // Background refetch so the cache stays fresh without blocking the user.
      void queryClient.invalidateQueries({ queryKey: balanceQueryKey(employeeId, locationId) });
    },
  });

  const submit = useCallback(
    async (params: WriteBalanceParams): Promise<BalanceCell> => {
      const cellKey = `${params.employeeId}:${params.locationId}`;

      // Chain onto any existing in-flight write for this cell.
      const prev = writeQueues.current.get(cellKey) ?? Promise.resolve();

      const thisWrite = prev
        .catch(() => undefined) // previous failure must not block the queue
        .then(async () => {
          // Re-read the committed snapshot AFTER the previous write settled.
          const snapshot = queryClient.getQueryData<BalanceCell>(
            balanceQueryKey(params.employeeId, params.locationId)
          );
          return mutation.mutateAsync({ ...params, _snapshot: snapshot });
        });

      // Store a swallowed version so a failing write doesn't abort the queue.
      writeQueues.current.set(
        cellKey,
        thisWrite.catch(() => undefined)
      );

      return thisWrite;
    },
    [mutation, queryClient]
  );

  return {
    submit,
    isPending: mutation.isPending,
    isConfirmed: mutation.isSuccess,
    isRolledBack: mutation.isError,
    error: mutation.error,
    data: mutation.data,
    reset: mutation.reset,
  };
}
