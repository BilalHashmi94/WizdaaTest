import type { BalanceCell } from "@/lib/types";

interface Props {
  cell: BalanceCell;
  isStale: boolean;
  selected: boolean;
  onSelect: () => void;
}

export function EmployeeBalanceCell({ cell, isStale, selected, onSelect }: Props) {
  const asOf = new Date(cell.asOf).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${cell.locationId}: ${cell.available} days available${isStale ? ", data may be outdated" : ""}`}
      data-testid={`balance-cell-${cell.locationId}`}
      style={{
        display: "flex",
        gap: "1rem",
        alignItems: "center",
        padding: "0.5rem 1rem",
        border: selected ? "2px solid #2563eb" : "1px solid #d1d5db",
        borderRadius: "6px",
        background: selected ? "#eff6ff" : "white",
        cursor: "pointer",
        width: "100%",
        textAlign: "left",
      }}
    >
      <span style={{ fontWeight: 600, minWidth: "8ch" }}>{cell.locationId}</span>
      <span data-testid={`available-${cell.locationId}`}>
        {cell.available} day{cell.available !== 1 ? "s" : ""} available
      </span>
      {isStale && (
        <span
          data-testid={`stale-${cell.locationId}`}
          aria-label="Data may be outdated"
          role="img"
          style={{ color: "#b45309", fontSize: "0.75rem" }}
        >
          ⚠ stale
        </span>
      )}
      <span
        data-testid={`asof-${cell.locationId}`}
        style={{ marginLeft: "auto", fontSize: "0.75rem", color: "#6b7280" }}
      >
        as of {asOf}
      </span>
    </button>
  );
}
