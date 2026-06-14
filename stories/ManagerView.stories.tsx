/**
 * Storybook stories for the Manager view.
 *
 * States covered:
 *   Loading              — requests fetch in-flight
 *   Empty                — no pending requests
 *   Normal               — two pending requests visible
 *   BalanceRevalidating  — per-cell read in-flight on request open
 *   ApproveBlocked       — live balance insufficient at open time
 *   Approved             — approve succeeds; balance decremented
 *   Denied               — deny succeeds; balance unchanged
 *   HCMRejectedOnApprove — POST /api/hcm/balance returns 409; rolled back
 *   SilentWrongOnApprove — silentWrong flag; rolled back, manager informed
 */
import React from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within, waitFor } from "@storybook/test";
import { http, HttpResponse } from "msw";
import { seedStore } from "../mocks/hcmStore";
import { FULL_SEED, PENDING_REQUESTS_SEED, FailureFlags, seedRequests } from "../mocks/seed";
import { handlers } from "../mocks/handlers";

import { ManagerView } from "../features/manager";

// ─── Meta ─────────────────────────────────────────────────────────────────────

const meta: Meta<typeof ManagerView> = {
  title: "Features/ManagerView",
  component: ManagerView,
  parameters: { layout: "padded" },
  // Seed requests before every story
  decorators: [
    (Story) => {
      seedRequests(PENDING_REQUESTS_SEED);
      return <Story />;
    },
  ],
};
export default meta;
type Story = StoryObj<typeof ManagerView>;

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function openRequest(canvas: ReturnType<typeof within>, reqId: string) {
  await waitFor(() => canvas.getByTestId(`request-item-${reqId}`));
  await userEvent.click(canvas.getByTestId(`request-item-${reqId}`));
  await waitFor(() => canvas.getByTestId("request-detail"));
}

// ─── 1. Loading ───────────────────────────────────────────────────────────────

export const Loading: Story = {
  parameters: {
    msw: {
      handlers: [http.get("/api/hcm/requests", () => new Promise<Response>(() => {}))],
    },
  },
};

// ─── 2. Empty ─────────────────────────────────────────────────────────────────

export const Empty: Story = {
  decorators: [
    (Story) => {
      seedRequests([]);
      return <Story />;
    },
  ],
};

// ─── 3. Normal ────────────────────────────────────────────────────────────────

export const Normal: Story = {};

// ─── 4. Balance Revalidating ──────────────────────────────────────────────────

export const BalanceRevalidating: Story = {
  parameters: {
    msw: {
      // The balance read never resolves (revalidating state).
      // Spread defaults so the requests list still loads and the request can be opened.
      handlers: [http.get("/api/hcm/balance", () => new Promise<Response>(() => {})), ...handlers],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openRequest(canvas, "req-1");
    await waitFor(() => expect(canvas.getByTestId("balance-revalidating")).toBeInTheDocument());
  },
};

// ─── 5. Approve Blocked ───────────────────────────────────────────────────────

export const ApproveBlocked: Story = {
  decorators: [
    (Story) => {
      // Seed with balance lower than the request days (3 > 2)
      seedStore([
        { employeeId: "emp-1", locationId: "loc-us", available: 2 },
        { employeeId: "emp-2", locationId: "loc-eu", available: 3 },
      ]);
      seedRequests(PENDING_REQUESTS_SEED);
      return <Story />;
    },
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openRequest(canvas, "req-1"); // req-1: 3 days, balance 2 → insufficient
    await waitFor(() =>
      expect(canvas.getByTestId("balance-insufficient-warning")).toBeInTheDocument()
    );
    expect(canvas.getByTestId("approve-button")).toBeDisabled();
  },
};

// ─── 6. Approved ─────────────────────────────────────────────────────────────

export const Approved: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openRequest(canvas, "req-1");
    await waitFor(() => expect(canvas.getByTestId("approve-button")).not.toBeDisabled(), {
      timeout: 3000,
    });
    await userEvent.click(canvas.getByTestId("approve-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-approved")).toBeInTheDocument(), {
      timeout: 5000,
    });
  },
};

// ─── 7. Denied ────────────────────────────────────────────────────────────────

export const Denied: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openRequest(canvas, "req-1");
    await waitFor(() => canvas.getByTestId("deny-button"));
    await userEvent.click(canvas.getByTestId("deny-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-denied")).toBeInTheDocument(), {
      timeout: 5000,
    });
  },
};

// ─── 8. HCM Rejected on Approve ──────────────────────────────────────────────

export const HCMRejectedOnApprove: Story = {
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
    await openRequest(canvas, "req-1");
    await waitFor(() => expect(canvas.getByTestId("approve-button")).not.toBeDisabled(), {
      timeout: 3000,
    });
    await userEvent.click(canvas.getByTestId("approve-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
  },
};

// ─── 9. Silent-Wrong on Approve Recovered ─────────────────────────────────────

export const SilentWrongOnApproveRecovered: Story = {
  decorators: [
    (Story) => {
      seedStore(FULL_SEED, FailureFlags.silentWrong());
      seedRequests(PENDING_REQUESTS_SEED);
      return <Story />;
    },
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openRequest(canvas, "req-1");
    await waitFor(() => expect(canvas.getByTestId("approve-button")).not.toBeDisabled(), {
      timeout: 3000,
    });
    await userEvent.click(canvas.getByTestId("approve-button"));
    await waitFor(() => expect(canvas.getByTestId("banner-rolled-back")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Balance restored to authoritative value (10)
    expect(canvas.getByTestId("live-balance")).toHaveTextContent("10");
  },
};
