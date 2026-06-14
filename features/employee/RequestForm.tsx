"use client";
import { useEffect, useRef, useState } from "react";
import { useBalance, useSubmitRequest } from "@/lib/state";
import type { EmployeeId, LocationId } from "@/lib/types";
import { RequestStatusBanner } from "./RequestStatusBanner";
import { BalanceUpdatedNotice } from "./BalanceUpdatedNotice";

interface Props {
  employeeId: EmployeeId;
  locationId: LocationId;
}

export function RequestForm({ employeeId, locationId }: Props) {
  const { data: balance } = useBalance(employeeId, locationId);
  const {
    submit,
    isPending,
    isConfirmed,
    isRolledBack,
    error,
    data: confirmed,
    reset,
  } = useSubmitRequest();

  const [daysInput, setDaysInput] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [balanceNotice, setBalanceNotice] = useState<{
    previousBalance: number;
  } | null>(null);

  // Sync latest daysInput into a ref so the balance-change effect always sees current value
  // without re-running on every keystroke.
  const daysInputRef = useRef(daysInput);
  useEffect(() => {
    daysInputRef.current = daysInput;
  }, [daysInput]);

  // Detect mid-session balance change while form has unsaved input.
  const prevBalanceRef = useRef<number | undefined>(balance?.available);
  useEffect(() => {
    const prev = prevBalanceRef.current;
    const curr = balance?.available;
    if (curr !== undefined && prev !== undefined && curr !== prev && daysInputRef.current !== "") {
      setBalanceNotice({ previousBalance: prev });
    }
    prevBalanceRef.current = curr;
  }, [balance?.available]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    const days = parseInt(daysInput, 10);

    if (isNaN(days) || days <= 0) {
      setValidationError("Please enter a positive number of days.");
      return;
    }

    if (balance !== undefined && days > balance.available) {
      setValidationError(`Cannot request ${days} days — only ${balance.available} available.`);
      return;
    }

    try {
      await submit({
        employeeId,
        locationId,
        days,
        clientRequestId: crypto.randomUUID(),
      });
      setDaysInput("");
    } catch {
      // isRolledBack drives the banner; no additional handling needed here
    }
  };

  const handleRetry = () => {
    reset();
    // Keep daysInput so the user can re-submit without re-typing
  };

  const handleDismiss = () => {
    reset();
    setDaysInput("");
  };

  return (
    <div data-testid="request-form-container">
      {balanceNotice && balance?.available !== undefined && (
        <BalanceUpdatedNotice
          previousBalance={balanceNotice.previousBalance}
          currentBalance={balance.available}
          onDismiss={() => setBalanceNotice(null)}
        />
      )}

      <RequestStatusBanner
        isPending={isPending}
        isConfirmed={isConfirmed}
        isRolledBack={isRolledBack}
        error={error}
        confirmedBalance={confirmed?.available}
        onRetry={handleRetry}
        onDismiss={handleDismiss}
      />

      {!isConfirmed && (
        <form
          onSubmit={handleSubmit}
          data-testid="request-form"
          aria-label="Request time off"
          style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.75rem" }}
        >
          <label htmlFor={`days-input-${locationId}`} style={{ fontWeight: 500 }}>
            Days to request
            {balance !== undefined && (
              <span
                style={{
                  marginLeft: "0.5rem",
                  color: "#6b7280",
                  fontWeight: 400,
                  fontSize: "0.875rem",
                }}
              >
                (max {balance.available})
              </span>
            )}
          </label>
          <input
            id={`days-input-${locationId}`}
            type="number"
            min="1"
            value={daysInput}
            onChange={(e) => {
              setDaysInput(e.target.value);
              setValidationError(null);
              if (isRolledBack) reset();
            }}
            disabled={isPending}
            aria-describedby={validationError ? `days-error-${locationId}` : undefined}
            data-testid="days-input"
            style={{
              padding: "0.375rem 0.5rem",
              borderRadius: "4px",
              border: "1px solid #d1d5db",
              width: "8ch",
            }}
          />
          {validationError && (
            <p
              id={`days-error-${locationId}`}
              role="alert"
              data-testid="validation-error"
              style={{ color: "#dc2626", margin: 0, fontSize: "0.875rem" }}
            >
              {validationError}
            </p>
          )}
          <button
            type="submit"
            disabled={isPending || !daysInput}
            data-testid="submit-button"
            style={{
              alignSelf: "flex-start",
              padding: "0.5rem 1rem",
              borderRadius: "4px",
              cursor: isPending || !daysInput ? "default" : "pointer",
            }}
          >
            {isPending ? "Submitting…" : "Request time off"}
          </button>
        </form>
      )}
    </div>
  );
}
