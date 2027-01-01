"use client";

import { useRoute } from "@/lib/router";
import { PageSkeleton } from "./skeletons";
import { variantForPath } from "./route-variant";

/** Fallback بخش‌هایی از SPA که کد آن‌ها هنگام نیاز دانلود می‌شود. */
export function RouteLoading() {
  const { path } = useRoute();
  return <PageSkeleton variant={variantForPath(path)} />;
}
