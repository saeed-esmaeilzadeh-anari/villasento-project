"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { StayDetailView } from "@/views/StayDetailView";
import { StaySessionBootstrap } from "@/components/site/StaySessionBootstrap";
import type { StayDetailT } from "@/lib/api";

/** QueryClientProvider shell for SSR-rendered stay detail pages */
export function StayDetailShell({ initialData }: { initialData: StayDetailT; refSlug?: string | null }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } })
  );
  return (
    <QueryClientProvider client={client}>
      <StaySessionBootstrap />
      <StayDetailView initialData={initialData} />
    </QueryClientProvider>
  );
}
