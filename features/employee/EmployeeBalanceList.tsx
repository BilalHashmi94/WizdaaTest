import { useBalance } from "@/lib/state";
import { EmployeeBalanceCell } from "./EmployeeBalanceCell";
import type { EmployeeId, LocationId } from "@/lib/types";

interface Props {
  employeeId: EmployeeId;
  locationIds: LocationId[];
  selectedLocation: LocationId | null;
  onSelectLocation: (locationId: LocationId) => void;
}

export function EmployeeBalanceList({
  employeeId,
  locationIds,
  selectedLocation,
  onSelectLocation,
}: Props) {
  if (locationIds.length === 0) {
    return <p data-testid="empty-locations">No time-off balances found.</p>;
  }

  return (
    <ul
      data-testid="balance-list"
      style={{
        listStyle: "none",
        padding: 0,
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
      }}
    >
      {locationIds.map((locationId) => (
        <LocationBalanceRow
          key={locationId}
          employeeId={employeeId}
          locationId={locationId}
          selected={locationId === selectedLocation}
          onSelect={() => onSelectLocation(locationId)}
        />
      ))}
    </ul>
  );
}

function LocationBalanceRow({
  employeeId,
  locationId,
  selected,
  onSelect,
}: {
  employeeId: EmployeeId;
  locationId: LocationId;
  selected: boolean;
  onSelect: () => void;
}) {
  const { data, isLoading, isStale } = useBalance(employeeId, locationId);

  if (isLoading && !data) {
    return (
      <li>
        <div
          data-testid={`loading-${locationId}`}
          aria-busy="true"
          aria-label={`Loading balance for ${locationId}`}
          style={{ padding: "0.5rem 1rem", background: "#f3f4f6", borderRadius: "6px" }}
        >
          Loading {locationId}…
        </div>
      </li>
    );
  }

  if (!data) return null;

  return (
    <li>
      <EmployeeBalanceCell cell={data} isStale={isStale} selected={selected} onSelect={onSelect} />
    </li>
  );
}
