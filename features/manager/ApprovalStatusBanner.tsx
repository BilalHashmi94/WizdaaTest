interface Props {
  isApproved: boolean;
  isDenied: boolean;
  isRolledBack: boolean;
  isBlocked: boolean;
  blockedDetails?: { available: number; required: number };
  error: Error | null;
  onDismiss: () => void;
  onRetry: () => void;
}

export function ApprovalStatusBanner({
  isApproved,
  isDenied,
  isRolledBack,
  isBlocked,
  blockedDetails,
  error,
  onDismiss,
  onRetry,
}: Props) {
  if (isApproved) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="banner-approved"
        style={{ padding: "0.75rem", background: "#d1fae5", borderRadius: "4px" }}
      >
        Request approved.
        <button type="button" onClick={onDismiss} style={{ marginLeft: "1rem" }}>
          Dismiss
        </button>
      </div>
    );
  }

  if (isDenied) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="banner-denied"
        style={{ padding: "0.75rem", background: "#f3f4f6", borderRadius: "4px" }}
      >
        Request denied.
        <button type="button" onClick={onDismiss} style={{ marginLeft: "1rem" }}>
          Dismiss
        </button>
      </div>
    );
  }

  if (isBlocked && blockedDetails) {
    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="banner-blocked"
        style={{ padding: "0.75rem", background: "#fef3c7", borderRadius: "4px" }}
      >
        <p style={{ margin: "0 0 0.25rem" }}>
          Cannot approve: balance changed since this request was filed.
        </p>
        <p style={{ margin: 0, fontSize: "0.875rem" }}>
          Available: {blockedDetails.available} days — Required: {blockedDetails.required} days.
        </p>
      </div>
    );
  }

  if (isRolledBack) {
    const message = error instanceof Error ? error.message : "Approval could not be confirmed.";
    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="banner-rolled-back"
        style={{ padding: "0.75rem", background: "#fee2e2", borderRadius: "4px" }}
      >
        <p style={{ margin: "0 0 0.5rem" }}>{message}</p>
        <p style={{ margin: "0 0 0.5rem", fontSize: "0.875rem" }}>
          Balance has been restored. You can retry or contact HCM support.
        </p>
        <button type="button" onClick={onRetry} data-testid="retry-button">
          Retry
        </button>
        <button type="button" onClick={onDismiss} style={{ marginLeft: "0.5rem" }}>
          Dismiss
        </button>
      </div>
    );
  }

  return null;
}
