"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { StaySessionBootstrap } from "@/components/site/StaySessionBootstrap";
import { HostStaysView } from "@/views/HostStaysView";

export function HostStaysShell() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }),
  );

  return (
    <QueryClientProvider client={client}>
      <StaySessionBootstrap />
      <div className="vs-app-atmosphere min-h-screen flex flex-col">
        <Header static />
        <main className="flex-1">
          <HostStaysView />
        </main>
        <Footer />
      </div>
    </QueryClientProvider>
  );
}
