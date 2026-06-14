import type { Preview } from "@storybook/react";
import { initialize, mswLoader } from "msw-storybook-addon";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { handlers } from "../mocks/handlers";
import { seedStore } from "../mocks/hcmStore";
import { DEFAULT_SEED } from "../mocks/seed";

// Start the MSW service worker. Unhandled requests are bypassed so stories can
// opt out of mocking specific endpoints without breaking other network calls.
initialize({ onUnhandledRequest: "bypass" });

const preview: Preview = {
  loaders: [mswLoader],
  decorators: [
    (Story) => {
      // Fresh QueryClient per story so cache doesn't leak between stories.
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
      });
      // Reset HCM store to default seed before each story.
      seedStore(DEFAULT_SEED);
      return (
        <QueryClientProvider client={qc}>
          <Story />
        </QueryClientProvider>
      );
    },
  ],
  parameters: {
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    // Register all default HCM handlers globally so every story has working API
    // responses by default. Per-story parameters.msw.handlers override or extend
    // these for failure-mode scenarios.
    msw: {
      handlers,
    },
  },
};

export default preview;
