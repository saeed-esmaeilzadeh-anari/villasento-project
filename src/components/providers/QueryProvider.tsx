"use client";

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * One React Query client for the whole App Router tree.
 *
 * Server-rendered routes also render client components such as PropertyCard.
 * Keeping the provider in the root layout makes query hooks available on
 * landing, city, region, article, property and hash-SPA routes alike.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
