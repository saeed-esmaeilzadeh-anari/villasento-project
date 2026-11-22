"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { StayResultsView } from "@/views/StayResultsView";
import { StaySessionBootstrap } from "@/components/site/StaySessionBootstrap";
import type { StayQueryState } from "@/lib/stayUrl";
import type { StayPlaceMeta } from "@/components/site/StaySearchHeader";

/** QueryClientProvider shell for SSR-rendered stay pages (hash-SPA provider is not mounted on clean routes) */
export function StayResultsShell({
  place,
  scope,
  initialQuery,
}: {
  place: StayPlaceMeta;
  scope: { cityId?: string; region?: string };
  initialQuery: StayQueryState;
}) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } })
  );
  return (
    <QueryClientProvider client={client}>
      <StaySessionBootstrap />
      <StayResultsView place={place} scope={scope} initialQuery={initialQuery} />
    </QueryClientProvider>
  );
}
