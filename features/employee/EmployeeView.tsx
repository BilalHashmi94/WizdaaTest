"use client";
import { useState } from "react";
import { useCorpus } from "@/lib/state";
import type { EmployeeId, LocationId } from "@/lib/types";
import { EmployeeBalanceList } from "./EmployeeBalanceList";
import { RequestForm } from "./RequestForm";

interface Props {
  employeeId: EmployeeId;
}

export function EmployeeView({ employeeId }: Props) {
  const [selectedLocation, setSelectedLocation] = useState<LocationId | null>(null);
  const { data: corpus, isLoading, isError } = useCorpus();

  if (isLoading) {
    return (
      <div data-testid="employee-view-loading" aria-busy="true" aria-label="Loading balances">
        <p>Loading balances…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div role="alert" data-testid="employee-view-error">
        Failed to load balances. Please refresh the page.
      </div>
    );
  }

  const locationIds: LocationId[] = corpus
    ? corpus.cells.filter((c) => c.employeeId === employeeId).map((c) => c.locationId)
    : [];

  return (
    <main data-testid="employee-view">
      <h2 style={{ marginTop: 0 }}>Your Time-Off Balances</h2>
      <EmployeeBalanceList
        employeeId={employeeId}
        locationIds={locationIds}
        selectedLocation={selectedLocation}
        onSelectLocation={setSelectedLocation}
      />
      {selectedLocation !== null && (
        <section
          data-testid="request-section"
          style={{
            marginTop: "1.5rem",
            padding: "1rem",
            border: "1px solid #e5e7eb",
            borderRadius: "6px",
          }}
        >
          <h3 style={{ marginTop: 0 }}>Request Time Off — {selectedLocation}</h3>
          <RequestForm employeeId={employeeId} locationId={selectedLocation} />
        </section>
      )}
    </main>
  );
}
