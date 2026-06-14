/**
 * Provider test: proves QueryClientProvider is wired into the component tree.
 * A component that calls useQueryClient() throws if no provider is present.
 */
import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useQueryClient } from "@tanstack/react-query";
import { Providers } from "@/app/providers";

function QueryClientProbe() {
  const client = useQueryClient();
  return <div data-testid="qc-status">{client ? "client-present" : "missing"}</div>;
}

describe("QueryClientProvider", () => {
  it("provides a QueryClient to the component tree", () => {
    render(
      <Providers>
        <QueryClientProbe />
      </Providers>
    );
    expect(screen.getByTestId("qc-status")).toHaveTextContent("client-present");
  });

  it("throws when useQueryClient is called outside provider", () => {
    // Suppress React's console.error for the expected throw.
    const originalError = console.error;
    console.error = () => {};
    expect(() => render(<QueryClientProbe />)).toThrow();
    console.error = originalError;
  });
});
