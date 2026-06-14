"use client";
import { useState } from "react";
import { useRequests } from "@/lib/state/useRequests";
import type { TimeOffRequest, RequestId } from "@/lib/types";
import { PendingRequestList } from "./PendingRequestList";
import { RequestDetail } from "./RequestDetail";

export function ManagerView() {
  // Store the full object, not just the ID, so RequestDetail stays mounted after
  // approve/deny invalidates + refetches the requests list (which removes the decided item).
  const [selectedRequest, setSelectedRequest] = useState<TimeOffRequest | null>(null);
  const { data: requests, isLoading, isError } = useRequests();

  if (isLoading) {
    return (
      <div data-testid="manager-view-loading" aria-busy="true" aria-label="Loading requests">
        <p>Loading pending requests…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div role="alert" data-testid="manager-view-error">
        Failed to load requests. Please refresh the page.
      </div>
    );
  }

  const handleSelect = (id: RequestId) => {
    const req = requests?.find((r) => r.id === id) ?? null;
    setSelectedRequest(req);
  };

  return (
    <main data-testid="manager-view">
      <h2 style={{ marginTop: 0 }}>Pending Requests</h2>

      {selectedRequest ? (
        <RequestDetail request={selectedRequest} onBack={() => setSelectedRequest(null)} />
      ) : (
        <PendingRequestList requests={requests ?? []} selectedId={null} onSelect={handleSelect} />
      )}
    </main>
  );
}
