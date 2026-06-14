/**
 * Typed HCM API client.
 *
 * All requests go through this module so error normalization, idempotency headers,
 * and timeout handling are in one place rather than scattered across hooks.
 */
import type { BalanceCell, EmployeeId, LocationId, RequestId, TimeOffRequest } from "@/lib/types";

// ─── Error types ─────────────────────────────────────────────────────────────

export type HCMErrorCode =
  | "insufficient_balance"
  | "invalid_dimension"
  | "version_conflict"
  | "unknown";

/**
 * Thrown by `useApproveRequest` when the live balance at approval-click time is
 * insufficient for the request. Not a network error — a domain guard.
 */
export class BlockedByBalanceError extends Error {
  constructor(
    public readonly available: number,
    public readonly required: number,
    public readonly cell: BalanceCell
  ) {
    super(`Insufficient balance at approval time: ${available} available, ${required} required`);
    this.name = "BlockedByBalanceError";
  }
}

export class HCMError extends Error {
  constructor(
    public readonly code: HCMErrorCode,
    public readonly status: number,
    message: string,
    /** Returned by HCM on insufficient-balance 409 — the true current balance. */
    public readonly currentBalance?: number
  ) {
    super(message);
    this.name = "HCMError";
  }
}

// ─── Internal fetch wrapper ───────────────────────────────────────────────────

async function hcmFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

// ─── Read ─────────────────────────────────────────────────────────────────────

/** Read the authoritative balance for a single (employeeId, locationId) cell. */
export async function getBalance(
  employeeId: EmployeeId,
  locationId: LocationId
): Promise<BalanceCell> {
  const res = await hcmFetch(`/api/hcm/balance?employeeId=${employeeId}&locationId=${locationId}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HCMError(
      res.status === 422 ? "invalid_dimension" : "unknown",
      res.status,
      (body as { message?: string }).message ?? "HCM read failed"
    );
  }
  return res.json() as Promise<BalanceCell>;
}

// ─── Batch corpus ─────────────────────────────────────────────────────────────

export interface CorpusResult {
  cells: BalanceCell[];
  /** True when HCM advertised this as an expensive call (x-hcm-cost: expensive). */
  costly: boolean;
}

/**
 * Fetch the full corpus of balances (expensive — call sparingly).
 * The `costly` flag lets the data layer log/metric expensive calls.
 */
export async function getAllBalances(): Promise<CorpusResult> {
  const res = await hcmFetch("/api/hcm/balances");
  if (!res.ok) {
    throw new HCMError("unknown", res.status, "HCM corpus fetch failed");
  }
  const cells = (await res.json()) as BalanceCell[];
  return { cells, costly: res.headers.get("x-hcm-cost") === "expensive" };
}

// ─── Write ────────────────────────────────────────────────────────────────────

export interface WriteBalanceParams {
  employeeId: EmployeeId;
  locationId: LocationId;
  /** Positive integer — number of days to request (server decrements by this amount). */
  days: number;
  /**
   * Optimistic concurrency: the client sends the version it read.
   * HCM returns 409 version_conflict if the stored version has moved on.
   * Omit to skip the check (non-OCC path).
   */
  expectedVersion?: number;
  /** Idempotency key — retries with the same key must not double-decrement. */
  clientRequestId: string;
}

/**
 * Submit a time-off request delta to HCM.
 *
 * Returns the authoritative cell HCM acknowledged — but callers MUST verify
 * via `getBalance` afterward, because a 200 can be wrong (silent-wrong mode).
 */
export async function writeBalance(params: WriteBalanceParams): Promise<BalanceCell> {
  const res = await hcmFetch("/api/hcm/balance", {
    method: "POST",
    body: JSON.stringify(params),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      message?: string;
      code?: string;
      currentBalance?: number;
    };
    const code: HCMErrorCode =
      res.status === 409 && body.code === "version_conflict"
        ? "version_conflict"
        : res.status === 409
          ? "insufficient_balance"
          : res.status === 400 || res.status === 422
            ? "invalid_dimension"
            : "unknown";
    throw new HCMError(code, res.status, body.message ?? "HCM write failed", body.currentBalance);
  }

  return res.json() as Promise<BalanceCell>;
}

// ─── Requests ─────────────────────────────────────────────────────────────────

/** Fetch all pending time-off requests for the manager view. */
export async function listRequests(): Promise<TimeOffRequest[]> {
  const res = await hcmFetch("/api/hcm/requests");
  if (!res.ok) {
    throw new HCMError("unknown", res.status, "Failed to list requests");
  }
  return res.json() as Promise<TimeOffRequest[]>;
}

/**
 * Mark a request as approved in the request store.
 * The caller is responsible for having already written and verified the balance decrement.
 */
export async function approveRequestStatus(id: RequestId): Promise<TimeOffRequest> {
  const res = await hcmFetch(`/api/hcm/requests/${id}/approve`, { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new HCMError("unknown", res.status, body.message ?? "Approve failed");
  }
  return res.json() as Promise<TimeOffRequest>;
}

/** Mark a request as denied. Does not touch the balance. */
export async function denyRequestStatus(id: RequestId): Promise<TimeOffRequest> {
  const res = await hcmFetch(`/api/hcm/requests/${id}/deny`, { method: "POST" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new HCMError("unknown", res.status, body.message ?? "Deny failed");
  }
  return res.json() as Promise<TimeOffRequest>;
}
