import type { BalanceCell } from "@/lib/types";

export const STALE_THRESHOLD_MS = 30_000;
/** A version jump of 2+ means we missed at least one external mutation. */
export const VERSION_GAP_THRESHOLD = 2;

/** True when HCM's own timestamp for this cell is older than the staleness threshold. */
export function isCellStale(cell: BalanceCell, now = Date.now()): boolean {
  return now - new Date(cell.asOf).getTime() > STALE_THRESHOLD_MS;
}

/** True when `incoming` is so many versions ahead of `cached` that we likely missed mutations. */
export function hasVersionGap(cached: BalanceCell, incoming: BalanceCell): boolean {
  return incoming.version - cached.version >= VERSION_GAP_THRESHOLD;
}
