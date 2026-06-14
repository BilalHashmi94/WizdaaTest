"use client";
import { useQuery } from "@tanstack/react-query";
import { getBalance } from "@/lib/hcm/client";
import { useApproveRequest } from "@/lib/state/useApproveRequest";
import { useDenyRequest } from "@/lib/state/useDenyRequest";
import { balanceQueryKey } from "@/lib/types";
import type { TimeOffRequest } from "@/lib/types";
import { ApprovalStatusBanner } from "./ApprovalStatusBanner";

interface Props {
  request: TimeOffRequest;
  onBack: () => void;
}

export function RequestDetail({ request, onBack }: Props) {
  // staleTime: 0 ensures a fresh authoritative read fires every time this component mounts
  // (i.e. every time the manager opens a request). This is the "opening revalidation."
  const { data: liveBalance, isFetching: isRevalidating } = useQuery({
    queryKey: balanceQueryKey(request.employeeId, request.locationId),
    queryFn: () => getBalance(request.employeeId, request.locationId),
    staleTime: 0,
  });

  const {
    approve,
    isApproving,
    isApproved,
    isRolledBack,
    isBlocked,
    blockedAvailable,
    error: approveError,
    reset: resetApprove,
  } = useApproveRequest();

  const { deny, isDenying, isDenied, error: denyError, reset: resetDeny } = useDenyRequest();

  const openingBalanceInsufficient =
    liveBalance !== undefined && !isRevalidating && liveBalance.available < request.days;

  const isActing = isApproving || isDenying;
  const isDone = isApproved || isDenied;

  const handleDismiss = () => {
    resetApprove();
    resetDeny();
  };

  const handleRetry = () => {
    resetApprove();
    void approve(request);
  };

  return (
    <div data-testid="request-detail">
      <button
        type="button"
        onClick={onBack}
        data-testid="back-button"
        style={{ marginBottom: "1rem", fontSize: "0.875rem" }}
      >
        ← Back to list
      </button>

      <h3 style={{ marginTop: 0 }}>
        {request.employeeId} — {request.locationId}
      </h3>
      <p>
        Days requested: <strong data-testid="request-days">{request.days}</strong>
      </p>
      <p style={{ fontSize: "0.875rem", color: "#6b7280" }}>
        Submitted: {new Date(request.submittedAt).toLocaleDateString()}
      </p>

      {/* Live balance section — always re-fetched on mount */}
      <div
        data-testid="balance-context"
        style={{
          padding: "0.75rem",
          background: "#f9fafb",
          borderRadius: "4px",
          marginBottom: "1rem",
        }}
      >
        {isRevalidating && (
          <span data-testid="balance-revalidating" aria-busy="true">
            Validating current balance…
          </span>
        )}
        {liveBalance && (
          <span data-testid="live-balance">Current balance: {liveBalance.available} days</span>
        )}
        {openingBalanceInsufficient && (
          <div
            role="alert"
            data-testid="balance-insufficient-warning"
            style={{ marginTop: "0.5rem", color: "#b45309" }}
          >
            ⚠ Balance insufficient: {liveBalance!.available} available, {request.days} required.
            Approval blocked.
          </div>
        )}
      </div>

      <ApprovalStatusBanner
        isApproved={isApproved}
        isDenied={isDenied}
        isRolledBack={isRolledBack}
        isBlocked={isBlocked}
        blockedDetails={
          isBlocked && blockedAvailable !== undefined
            ? { available: blockedAvailable, required: request.days }
            : undefined
        }
        error={approveError ?? denyError}
        onDismiss={handleDismiss}
        onRetry={handleRetry}
      />

      {!isDone && (
        <div
          data-testid="action-buttons"
          style={{ display: "flex", gap: "0.75rem", marginTop: "0.75rem" }}
        >
          <button
            type="button"
            onClick={() => void approve(request)}
            disabled={isActing || openingBalanceInsufficient || isBlocked}
            data-testid="approve-button"
            style={{ padding: "0.5rem 1rem", borderRadius: "4px" }}
          >
            {isApproving ? "Approving…" : "Approve"}
          </button>
          <button
            type="button"
            onClick={() => void deny(request)}
            disabled={isActing}
            data-testid="deny-button"
            style={{ padding: "0.5rem 1rem", borderRadius: "4px" }}
          >
            {isDenying ? "Denying…" : "Deny"}
          </button>
        </div>
      )}
    </div>
  );
}
