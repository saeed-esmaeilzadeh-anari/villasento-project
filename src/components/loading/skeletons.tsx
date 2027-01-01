import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { LoadingVariant } from "./route-variant";

const LABEL = "در حال بارگذاری…";

/** فهرست یا شبکه‌ای از بلوک‌های هم‌اندازه — برای داده‌هایی که داخل صفحه دریافت می‌شوند. */
export function SkeletonList({
  count = 1,
  className = "space-y-3",
  itemClassName = "h-20 rounded-2xl",
  label = LABEL,
}: {
  count?: number;
  className?: string;
  itemClassName?: string;
  label?: string;
}) {
  return (
    <div className={className} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} className={itemClassName} />)}
    </div>
  );
}

function Lines({ widths }: { widths: string[] }) {
  return <div className="space-y-2.5">{widths.map((w, i) => <Skeleton key={i} className={cn("h-3.5", w)} />)}</div>;
}

function CardGrid({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl border bg-card">
          <Skeleton className="aspect-[4/3] rounded-none" />
          <div className="p-4"><Lines widths={["w-3/4", "w-1/2", "w-1/3"]} /></div>
        </div>
      ))}
    </div>
  );
}

const SHAPES: Record<LoadingVariant, () => React.ReactNode> = {
  home: () => (
    <>
      <Skeleton className="h-64 rounded-3xl md:h-80" />
      <Skeleton className="mb-4 mt-8 h-6 w-40" />
      <CardGrid count={3} />
    </>
  ),
  results: () => (
    <>
      <Skeleton className="h-14 rounded-2xl" />
      <Skeleton className="mb-4 mt-6 h-5 w-48" />
      <CardGrid count={6} />
    </>
  ),
  detail: () => (
    <>
      <Skeleton className="mb-4 h-7 w-2/3 max-w-md" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <Skeleton className="aspect-[16/10] rounded-2xl" />
          <Lines widths={["w-full", "w-11/12", "w-4/5", "w-2/3"]} />
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    </>
  ),
  article: () => (
    <div className="mx-auto max-w-3xl">
      <Skeleton className="h-8 w-4/5" />
      <Skeleton className="mb-6 mt-3 h-3.5 w-40" />
      <Skeleton className="mb-6 aspect-[16/9] rounded-2xl" />
      <Lines widths={["w-full", "w-full", "w-11/12", "w-full", "w-3/4"]} />
    </div>
  ),
  dashboard: () => (
    <>
      <Skeleton className="mb-5 h-7 w-44" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
      </div>
      <div className="mt-5 space-y-3">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
      </div>
    </>
  ),
  form: () => (
    <div className="mx-auto max-w-2xl space-y-5">
      <Skeleton className="h-7 w-52" />
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-11 rounded-xl" />
        </div>
      ))}
      <Skeleton className="h-11 w-36 rounded-xl" />
    </div>
  ),
};

/** اسکلتون تمام‌صفحه، هم‌شکل محتوای مقصد. */
export function PageSkeleton({ variant, label = "در حال بارگذاری صفحه…" }: { variant: LoadingVariant; label?: string }) {
  return (
    <div className="mx-auto min-h-[70vh] w-full max-w-7xl px-4 py-8" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {SHAPES[variant]()}
    </div>
  );
}
