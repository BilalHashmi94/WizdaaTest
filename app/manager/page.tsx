import Link from "next/link";
import { ManagerView } from "@/features/manager";

export default function ManagerPage() {
  return (
    <div style={{ padding: "1rem 2rem", fontFamily: "system-ui, sans-serif" }}>
      <nav
        style={{
          display: "flex",
          alignItems: "center",
          gap: "1.5rem",
          marginBottom: "1.5rem",
          paddingBottom: "0.75rem",
          borderBottom: "1px solid #e5e7eb",
        }}
      >
        <Link href="/" style={{ color: "#6b7280", textDecoration: "none", fontSize: "0.9rem" }}>
          ← Home
        </Link>
      </nav>
      <ManagerView />
    </div>
  );
}
