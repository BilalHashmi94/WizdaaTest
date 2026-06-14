/**
 * Storybook stories for the Employee view.
 *
 * States covered:
 *   Loading              — corpus fetch in-flight
 *   Empty                — employee has no locations in HCM
 *   Normal               — multi-location employee (emp-3, 3 rows)
 *   Stale                — cell asOf > 30 s ago; stale indicator visible
 *   OptimisticPending    — write in-flight; pending banner
 *   Approved             — request confirmed; remaining balance shown
 *   RolledBack           — HCM rejected; rollback banner with retry
 *   SilentWrongRecovered — silent-wrong detected; rollback, user informed
 *   BalanceRefreshedMidSession — cache update arrives while form has typed input
 */
import React, { useEffect } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within, waitFor } from "@storybook/test";
import { http, HttpResponse } from "msw";
import { useQueryClient } from "@tanstack/react-query";
import { seedStore } from "../mocks/hcmStore";
import { FULL_SEED, SINGLE_SEED, FailureFlags } from "../mocks/seed";
import { handlers } from "../mocks/handlers";
import { balanceQueryKey, toEmployeeId, toLocationId } from "../lib/types";
import type { BalanceCell, EmployeeId } from "../lib/types";
import { EmployeeView } from "../features/employee";

// ─── Meta ─────────────────────────────────────────────────────────────────────

const meta: Meta<typeof EmployeeView> = {
  title: "Features/EmployeeView",
  component: EmployeeView,
  parameters: { layout: "padded" },
};
export default meta;
type Story = StoryObj<typeof EmployeeView>;

// ─── 1. Loading ───────────────────────────────────────────────────────────────

export const Loading: Story = {
  args: { employeeId: toEmployeeId("emp-1") },
  parameters: {
    msw: {
      handlers: [http.get("/api/hcm/balances", () => new Promise<Response>(() => {}))],
    },
  },
};

// ─── 2. Empty ─────────────────────────────────────────────────────────────────

export const Empty: Story = {
  args: { employeeId: toEmployeeId("emp-99") },
  parameters: {
    msw: {
      handlers: [
        // getAllBalances() parses response body as raw BalanceCell[] array
        http.get("/api/hcm/balances", () => HttpResponse.json([])),
      ],
    },
  },
};

// ─── 3. Normal (multi-location) ───────────────────────────────────────────────

export const Normal: Story = {
  args: { employeeId: toEmployeeId("emp-3") },
  // Uses DEFAULT_SEED from global decorator (emp-3 has US, EU, APAC)
};

// ─── 4. Stale ─────────────────────────────────────────────────────────────────

export const Stale: Story = {
  args: { employeeId: toEmployeeId("emp-1") },
  parameters: {
    msw: {
      handlers: [
        http.get("/api/hcm/balances", () => {
          const staleAsOf = new Date(Date.now() - 60_000).toISOString();
          return HttpResponse.json(
            FULL_SEED.filter((s) => s.employeeId === "emp-1").map((s, i) => ({
              employeeId: s.employeeId,
              locationId: s.locationId,
              available: s.available,
              asOf: staleAsOf,
              version: i + 1,
            })),
            { headers: { "x-hcm-cost": "expensive" } }
          );
        }),
        http.get("/api/hcm/balance", ({ request }) => {
          const url = new URL(request.url);
          const emp = url.searchParams.get("employeeId");
          const loc = url.searchParams.get("locationId");
          const entry = FULL_SEED.find((s) => s.employeeId === emp && s.locationId === loc);
          if (!entry) {
            return HttpResponse.json({ message: "Not found" }, { status: 422 });
          }
          return HttpResponse.json({
            employeeId: emp,
            locationId: loc,
            available: entry.available,
            asOf: new Date(Date.now() - 60_000).toISOString(),
            version: 1,
          });
        }),
      ],
    },
  },
};

// ─── 5. Optimistic Pending ────────────────────────────────────────────────────

export const OptimisticPending: Story = {
  args: { employeeId: toEmployeeId("emp-1") },
  parameters: {
    msw: {
      // Override goes first so MSW matches it before the default POST handler.
      // Default handlers are spread as fallback so corpus + per-cell reads still work.
      handlers: [http.post("/api/hcm/balance", () => new Promise<Response>(() => {})), ...handlers],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => canvas.getByTestId("balance-cell-loc-us"));
    await userEvent.click(canvas.getByTestId("balance-cell-loc-us"));
    await waitFor(() => canvas.getByTestId("days-input"));
    await userEvent.type(canvas.getByTestId("days-input"), "3");
    await userEvent.click(canvas.getByTestId("submit-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-pending")).toBeInTheDocument());
  },
};

// ─── 6. Approved ─────────────────────────────────────────────────────────────

export const Approved: Story = {
  args: { employeeId: toEmployeeId("emp-1") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => canvas.getByTestId("balance-cell-loc-us"));
    await userEvent.click(canvas.getByTestId("balance-cell-loc-us"));
    await waitFor(() => canvas.getByTestId("days-input"));
    await userEvent.type(canvas.getByTestId("days-input"), "3");
    await userEvent.click(canvas.getByTestId("submit-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-confirmed")).toBeInTheDocument(), {
      timeout: 5000,
    });
  },
};

// ─── 7. RolledBack ────────────────────────────────────────────────────────────

export const RolledBack: Story = {
  args: { employeeId: toEmployeeId("emp-1") },
  parameters: {
    msw: {
      handlers: [
        http.post("/api/hcm/balance", () =>
          HttpResponse.json(
            {
              message: "Insufficient balance",
              code: "insufficient_balance",
              currentBalance: 10,
            },
            { status: 409 }
          )
        ),
        ...handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => canvas.getByTestId("balance-cell-loc-us"));
    await userEvent.click(canvas.getByTestId("balance-cell-loc-us"));
    await waitFor(() => canvas.getByTestId("days-input"));
    await userEvent.type(canvas.getByTestId("days-input"), "3");
    await userEvent.click(canvas.getByTestId("submit-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
  },
};

// ─── 8. Silent-Wrong Recovered ────────────────────────────────────────────────

export const SilentWrongRecovered: Story = {
  args: { employeeId: toEmployeeId("emp-1") },
  decorators: [
    (Story) => {
      seedStore(SINGLE_SEED, FailureFlags.silentWrong());
      return <Story />;
    },
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => canvas.getByTestId("balance-cell-loc-us"));
    await userEvent.click(canvas.getByTestId("balance-cell-loc-us"));
    await waitFor(() => canvas.getByTestId("days-input"));
    await userEvent.type(canvas.getByTestId("days-input"), "3");
    await userEvent.click(canvas.getByTestId("submit-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Balance restored to original (10)
    expect(canvas.getByTestId("available-loc-us")).toHaveTextContent("10");
  },
};

// ─── 9. Balance Refreshed Mid-Session ─────────────────────────────────────────

/**
 * Wraps EmployeeView and simulates an external balance change (e.g. anniversary bonus)
 * by directly updating the QueryClient cache 800ms after mount.
 * The play function types into the form first, then waits for the notice.
 */
function BalanceRefreshWrapper({ employeeId }: { employeeId: EmployeeId }) {
  const queryClient = useQueryClient();
  const locId = toLocationId("loc-us");

  useEffect(() => {
    const timer = setTimeout(() => {
      const key = balanceQueryKey(employeeId, locId);
      const current = queryClient.getQueryData<BalanceCell>(key);
      if (current) {
        queryClient.setQueryData(key, {
          ...current,
          available: current.available + 5,
          version: current.version + 1,
          asOf: new Date().toISOString(),
        });
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [employeeId, locId, queryClient]);

  return <EmployeeView employeeId={employeeId} />;
}

export const BalanceRefreshedMidSession: Story = {
  render: (args) => <BalanceRefreshWrapper employeeId={args.employeeId} />,
  args: { employeeId: toEmployeeId("emp-1") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => canvas.getByTestId("balance-cell-loc-us"));
    await userEvent.click(canvas.getByTestId("balance-cell-loc-us"));
    await waitFor(() => canvas.getByTestId("days-input"));
    // User types before the external change arrives
    await userEvent.type(canvas.getByTestId("days-input"), "3");
    // Wait for the cache update (fires at 800ms) and the notice to appear
    await waitFor(() => expect(canvas.getByTestId("balance-updated-notice")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Form input is preserved
    expect(canvas.getByTestId("days-input")).toHaveValue(3);
  },
};
