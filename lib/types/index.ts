/**
 * Branded primitive types prevent accidentally mixing IDs of different entities.
 */
export type EmployeeId = string & { readonly __brand: "EmployeeId" };
export type LocationId = string & { readonly __brand: "LocationId" };
export type RequestId = string & { readonly __brand: "RequestId" };

/** Helper constructors — use in tests and seed data; prefer type assertions in production paths. */
export const toEmployeeId = (s: string): EmployeeId => s as EmployeeId;
export const toLocationId = (s: string): LocationId => s as LocationId;
export const toRequestId = (s: string): RequestId => s as RequestId;

/**
 * A single per-employee, per-location balance row as returned by HCM.
 * `version` is monotonically increasing — a higher version always wins.
 * `asOf` is the HCM server timestamp for staleness tracking.
 */
export interface BalanceCell {
  employeeId: EmployeeId;
  locationId: LocationId;
  /** Remaining balance in days. */
  available: number;
  /** ISO 8601 timestamp of when HCM last wrote this cell. */
  asOf: string;
  /** Monotonic version counter from HCM. */
  version: number;
}

/**
 * The full lifecycle of a time-off request.
 * Transitions are modeled as an exhaustive enum below.
 */
export interface TimeOffRequest {
  id: RequestId;
  employeeId: EmployeeId;
  locationId: LocationId;
  /** Number of days requested. */
  days: number;
  status: RequestStatus;
  submittedAt: string;
  decidedAt?: string;
  /** Idempotency key — retries carry the same id to prevent double-decrement. */
  clientRequestId: string;
}

/**
 * All legal states for a TimeOffRequest.
 *
 * State machine:
 *   draft → pending → approved | denied
 *   pending | approved → rolled_back   (when HCM contradicts after apparent success)
 *
 * "rolled_back" is the recoverable contradiction state — never silently drop it.
 */
export type RequestStatus = "draft" | "pending" | "approved" | "denied" | "rolled_back";

/**
 * Exhaustive map used for compile-time completeness checks.
 * Add a new status here and the compiler will flag every switch that needs updating.
 */
export type RequestStatusMap<T> = { [K in RequestStatus]: T };

/**
 * Type-level guard: this function must never be called.
 * Pass it the `default` branch of a switch over RequestStatus
 * to prove exhaustiveness at compile time.
 */
export function assertNever(x: never): never {
  throw new Error(`Unhandled RequestStatus: ${String(x)}`);
}

/**
 * The query key shape used by TanStack Query for per-cell balance queries.
 * Keeping it in one place prevents key mismatches across hooks.
 */
export const balanceQueryKey = (
  employeeId: EmployeeId,
  locationId: LocationId
): readonly [string, EmployeeId, LocationId] => ["balance", employeeId, locationId] as const;

/** Query key for the expensive batch corpus endpoint. */
export const balanceCorpusQueryKey = () => ["balance-corpus"] as const;

/** Query key for the pending-requests list used by the manager view. */
export const requestsQueryKey = () => ["requests"] as const;
