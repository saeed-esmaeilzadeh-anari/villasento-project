/** لودر برند — فقط برای انتظارهای تمام‌صفحه (بررسی دسترسی، انتظار طولانی). */
export function BrandLoader({ label = "در حال بارگذاری…" }: { label?: string }) {
  return (
    <div className="vs-delayed flex flex-col items-center justify-center gap-4 px-4 py-24" role="status" aria-busy="true">
      <img src="/icon.svg" alt="" width={64} height={64} className="vs-brand-mark h-16 w-16 rounded-2xl" />
      <span className="vs-brand-track" aria-hidden="true"><span /></span>
      <span className="text-xs font-bold text-muted-foreground">{label}</span>
    </div>
  );
}
