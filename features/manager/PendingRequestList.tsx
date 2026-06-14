import type { TimeOffRequest, RequestId } from "@/lib/types";

interface Props {
  requests: TimeOffRequest[];
  selectedId: RequestId | null;
  onSelect: (id: RequestId) => void;
}

export function PendingRequestList({ requests, selectedId, onSelect }: Props) {
  if (requests.length === 0) {
    return <p data-testid="empty-requests">No pending requests.</p>;
  }

  return (
    <ul
      data-testid="pending-request-list"
      style={{
        listStyle: "none",
        padding: 0,
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
      }}
    >
      {requests.map((req) => (
        <li key={req.id}>
          <button
            type="button"
            onClick={() => onSelect(req.id)}
            aria-pressed={req.id === selectedId}
            data-testid={`request-item-${req.id}`}
            style={{
              display: "flex",
              gap: "1rem",
              alignItems: "center",
              padding: "0.5rem 1rem",
              border: req.id === selectedId ? "2px solid #2563eb" : "1px solid #d1d5db",
              borderRadius: "6px",
              background: req.id === selectedId ? "#eff6ff" : "white",
              cursor: "pointer",
              width: "100%",
              textAlign: "left",
            }}
          >
            <span style={{ fontWeight: 600 }}>{req.employeeId}</span>
            <span>{req.locationId}</span>
            <span data-testid={`days-${req.id}`}>
              {req.days} day{req.days !== 1 ? "s" : ""}
            </span>
            <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "#6b7280" }}>
              {new Date(req.submittedAt).toLocaleDateString()}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
