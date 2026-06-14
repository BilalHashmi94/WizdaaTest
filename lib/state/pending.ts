/**
 * Tracks which `"${employeeId}:${locationId}"` cell keys currently have an
 * in-flight optimistic write mutation.
 *
 * Stored as query data under a sentinel key so it is accessible from both
 * `useSubmitRequest` (which locks/unlocks) and `useCorpus` (which reads before
 * propagating corpus data to individual cell caches).
 */
import type { QueryClient } from "@tanstack/react-query";

const PENDING_WRITES_KEY = ["__pending-cell-writes__"] as const;

export function getPendingWrites(qc: QueryClient): Set<string> {
  return qc.getQueryData<Set<string>>(PENDING_WRITES_KEY) ?? new Set();
}

export function addPendingWrite(qc: QueryClient, cellKey: string): void {
  const current = getPendingWrites(qc);
  qc.setQueryData(PENDING_WRITES_KEY, new Set([...current, cellKey]));
}

export function removePendingWrite(qc: QueryClient, cellKey: string): void {
  const current = getPendingWrites(qc);
  const next = new Set(current);
  next.delete(cellKey);
  qc.setQueryData(PENDING_WRITES_KEY, next);
}
