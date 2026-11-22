"use client";

import { useEffect } from "react";
import { useAuth, useCompare, useHistory } from "@/lib/store";

/**
 * Clean App Router pages do not mount the legacy hash-SPA AppShell.
 * Bootstrap the same session/persisted stores here so direct visits and
 * browser refreshes still restore the signed-in user's profile.
 */
export function StaySessionBootstrap() {
  const fetchMe = useAuth((state) => state.fetchMe);

  useEffect(() => {
    useCompare.persist.rehydrate();
    useHistory.persist.rehydrate();
    void fetchMe();
  }, [fetchMe]);

  return null;
}
