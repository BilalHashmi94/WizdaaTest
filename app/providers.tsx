"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { makeQueryClient } from "@/lib/state/queryClient";
import type { ReactNode } from "react";

interface ProvidersProps {
  children: ReactNode;
}

/**
 * App-wide providers mounted in the root layout.
 *
 * QueryClient is created in component state so each SSR request gets a fresh
 * instance, while the browser keeps one stable instance across navigations.
 */
export function Providers({ children }: ProvidersProps) {
  const [queryClient] = useState(() => makeQueryClient());
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
