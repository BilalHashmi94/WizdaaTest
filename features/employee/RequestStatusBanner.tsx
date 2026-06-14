interface Props {
  isPending: boolean;
  isConfirmed: boolean;
  isRolledBack: boolean;
  error: Error | null;
  confirmedBalance?: number;
  onRetry: () => void;
  onDismiss: () => void;
}

export function RequestStatusBanner({
  isPending,
  isConfirmed,
  isRolledBack,
  error,
  confirmedBalance,
  onRetry,
  onDismiss,
}: Props) {
  if (isPending) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="banner-pending"
        style={{ padding: "0.75rem", background: "#fef3c7", borderRadius: "4px" }}
      >
        Submitting request…
      </div>
    );
  }

  if (isConfirmed) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="banner-confirmed"
        style={{ padding: "0.75rem", background: "#d1fae5", borderRadius: "4px" }}
      >
        Request confirmed.{" "}
        {confirmedBalance !== undefined && <span>Remaining balance: {confirmedBalance} days.</span>}
        <button type="button" onClick={onDismiss} style={{ marginLeft: "1rem" }}>
          Dismiss
        </button>
      </div>
    );
  }

  if (isRolledBack) {
    const message = error instanceof Error ? error.message : "Request could not be confirmed.";
    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="banner-rolled-back"
        style={{ padding: "0.75rem", background: "#fee2e2", borderRadius: "4px" }}
      >
        <p style={{ margin: "0 0 0.5rem" }}>{message}</p>
        <p style={{ margin: "0 0 0.5rem", fontSize: "0.875rem" }}>
          Your balance has been restored. You can retry or contact support.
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
