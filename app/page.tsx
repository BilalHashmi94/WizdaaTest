import Link from "next/link";

export default function HomePage() {
  return (
    <main
      style={{
        padding: "3rem 2rem",
        fontFamily: "system-ui, sans-serif",
        maxWidth: "600px",
        margin: "0 auto",
      }}
    >
      <h1 style={{ marginBottom: "0.5rem" }}>ExampleHR — Time Off</h1>
      <p style={{ color: "#6b7280", marginBottom: "2.5rem" }}>
        A demo of optimistic + pessimistic data flows against a mock HCM (Workday/SAP-style)
        backend.
      </p>

      <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
        <Link
          href="/employee"
          style={{
            display: "block",
            padding: "1.25rem 1.5rem",
            border: "1px solid #d1d5db",
            borderRadius: "8px",
            textDecoration: "none",
            color: "#111827",
            flex: "1",
            minWidth: "200px",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: "1.1rem", marginBottom: "0.4rem" }}>
            Employee View →
          </div>
          <div style={{ fontSize: "0.875rem", color: "#6b7280" }}>
            See per-location balances, submit time-off requests, and observe optimistic UI with
            rollback on failure.
          </div>
        </Link>

        <Link
          href="/manager"
          style={{
            display: "block",
            padding: "1.25rem 1.5rem",
            border: "1px solid #d1d5db",
            borderRadius: "8px",
            textDecoration: "none",
            color: "#111827",
            flex: "1",
            minWidth: "200px",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: "1.1rem", marginBottom: "0.4rem" }}>
            Manager View →
          </div>
          <div style={{ fontSize: "0.875rem", color: "#6b7280" }}>
            Review pending requests and approve/deny against a live balance read at the moment of
            the click.
          </div>
        </Link>
      </div>

      <div
        style={{
          marginTop: "2rem",
          padding: "1rem",
          background: "#f9fafb",
          borderRadius: "6px",
          fontSize: "0.875rem",
          color: "#6b7280",
        }}
      >
        <strong style={{ color: "#374151" }}>Interactive state exploration:</strong> run{" "}
        <code
          style={{
            background: "#e5e7eb",
            padding: "0.1rem 0.4rem",
            borderRadius: "3px",
            fontFamily: "monospace",
          }}
        >
          npm run storybook
        </code>{" "}
        and open{" "}
        <a href="http://localhost:6006" style={{ color: "#2563eb" }}>
          localhost:6006
        </a>{" "}
        to see all 18 UI states with interaction tests.
      </div>
    </main>
  );
}
