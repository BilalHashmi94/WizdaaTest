interface Props {
  previousBalance: number;
  currentBalance: number;
  onDismiss: () => void;
}

export function BalanceUpdatedNotice({ previousBalance, currentBalance, onDismiss }: Props) {
  const delta = currentBalance - previousBalance;
  const sign = delta > 0 ? "+" : "";

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="balance-updated-notice"
      style={{
        padding: "0.5rem 0.75rem",
        background: "#eff6ff",
        border: "1px solid #bfdbfe",
        borderRadius: "4px",
        fontSize: "0.875rem",
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        marginBottom: "0.75rem",
      }}
    >
      <span>
        Balance updated ({sign}
        {delta} days). Current balance: {currentBalance} days.
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss balance update notice"
        style={{ marginLeft: "auto", fontSize: "0.75rem", cursor: "pointer" }}
      >
        ✕
      </button>
    </div>
  );
}
