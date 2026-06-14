/**
 * Pure reconciliation algorithm for merging an incoming cell (from corpus or refetch)
 * with the current cached cell.
 *
 * Invariants:
 *   - The cached value with the higher version always wins over an older incoming value.
 *   - A version gap (incoming − cached ≥ 2) is flagged as stale: we likely missed mutations.
 *   - Callers that have a pending optimistic delta must re-apply it on top of the result.
 */
import type { BalanceCell } from "@/lib/types";
import { hasVersionGap } from "./staleness";

export interface ReconcileResult {
  /** The cell value to store in the TanStack Query cache. */
  cell: BalanceCell;
  /**
   * True when the incoming cell arrived with a version gap (≥ 2 ahead of cached),
   * signalling that an external mutation was missed and the cell should be re-validated.
   */
  isStale: boolean;
}

/**
 * Merge `incoming` (corpus / background refetch) with `cached` (what TanStack Query holds).
 *
 * Rules:
 *   1. No cached entry → accept incoming as-is.
 *   2. incoming.version ≤ cached.version → discard incoming (our cached write is newer).
 *   3. incoming.version > cached.version → incoming becomes the new committed base.
 *      Mark stale if the version gap is ≥ VERSION_GAP_THRESHOLD.
 */
export function reconcileCell(
  cached: BalanceCell | undefined,
  incoming: BalanceCell
): ReconcileResult {
  if (!cached) {
    return { cell: incoming, isStale: false };
  }
  if (incoming.version <= cached.version) {
    return { cell: cached, isStale: false };
  }
  return { cell: incoming, isStale: hasVersionGap(cached, incoming) };
}
