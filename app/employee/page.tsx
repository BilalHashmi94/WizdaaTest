"use client";
import { useState } from "react";
import Link from "next/link";
import { EmployeeView } from "@/features/employee";
import { toEmployeeId } from "@/lib/types";

const EMPLOYEES = [
  { id: "emp-1", label: "Alice (emp-1) — US + EU" },
  { id: "emp-2", label: "Bob (emp-2) — US + EU" },
  { id: "emp-3", label: "Carol (emp-3) — US + EU + APAC" },
] as const;

export default function EmployeePage() {
  const [empId, setEmpId] = useState<string>("emp-1");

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
        <label style={{ fontSize: "0.9rem" }}>
          <span style={{ marginRight: "0.5rem", color: "#374151" }}>Employee:</span>
          <select
            value={empId}
            onChange={(e) => setEmpId(e.target.value)}
            style={{ padding: "0.25rem 0.5rem", borderRadius: "4px", border: "1px solid #d1d5db" }}
          >
            {EMPLOYEES.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
        {process.env.NODE_ENV === "development" && (
          <button
            onClick={() =>
              fetch("/api/hcm/dev/reset", { method: "POST" }).then(() => window.location.reload())
            }
            style={{
              marginLeft: "auto",
              padding: "0.25rem 0.75rem",
              fontSize: "0.8rem",
              color: "#9ca3af",
              background: "none",
              border: "1px solid #e5e7eb",
              borderRadius: "4px",
              cursor: "pointer",
            }}
          >
            Reset store
          </button>
        )}
      </nav>
      <EmployeeView key={empId} employeeId={toEmployeeId(empId)} />
    </div>
  );
}
