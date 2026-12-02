"use client";

import { BadgeCheck, Clock3, FileCheck2, Search, ShieldAlert, ShieldCheck, Undo2 } from "lucide-react";
import { faDateTime } from "@/lib/fa";
import type { TrustBadgeT } from "@/lib/api";

/**
 * Public trust panel for the property page (Phase 1).
 * Honesty rules: only real verification rows are shown; expired badges are
 * clearly marked as expired; the note states this is not a legal guarantee.
 */
export function TrustPanel({ trust, className }: { trust?: TrustBadgeT[]; className?: string }) {
  if (!trust || trust.length === 0) return null;
  const hasAny = trust.some((t) => t.status);
  if (!hasAny) return null;

  return (
    <section className={`rounded-2xl border bg-card p-5 ${className ?? ""}`} aria-label="وضعیت اعتبارسنجی ملک">
      <div className="flex items-center gap-2 mb-1">
        <ShieldCheck className="h-4.5 w-4.5 text-teal-600" />
        <h2 className="font-black text-sm">اعتبارسنجی و اعتماد</h2>
      </div>
      <p className="text-[11px] text-muted-foreground leading-5 mb-3">
        هر نشان به‌صورت جداگانه و بر اساس فرآیند بررسی واقعی صادر شده است؛ هیچ‌کدام به‌معنای ضمانت قانونی نیست.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {trust.map((t) => {
          if (!t.status) {
            return (
              <div key={t.kind} className="flex items-center gap-2.5 rounded-xl border border-dashed px-3 py-2.5">
                <Search className="h-4 w-4 text-muted-foreground/60" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-muted-foreground">{t.label}</div>
                  <div className="text-[10px] text-muted-foreground/70">برای این مورد درخواستی ثبت نشده است</div>
                </div>
              </div>
            );
          }
          if (t.status === "VERIFIED" && !t.expired) {
            return (
              <div key={t.kind} className="flex items-center gap-2.5 rounded-xl border border-teal-200 bg-teal-50/50 px-3 py-2.5">
                <BadgeCheck className="h-4 w-4 text-teal-600 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-teal-800">{t.label}</div>
                  <div className="text-[10px] text-teal-700/80">
                    تأییدشده{t.verifiedAt ? ` · ${faDateTime(t.verifiedAt)}` : ""}
                    {t.expiresAt ? ` · اعتبار تا ${faDateTime(t.expiresAt)}` : ""}
                  </div>
                </div>
              </div>
            );
          }
          if (t.status === "VERIFIED" && t.expired) {
            return (
              <div key={t.kind} className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/50 px-3 py-2.5">
                <Undo2 className="h-4 w-4 text-amber-600 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-amber-800">{t.label}</div>
                  <div className="text-[10px] text-amber-700/80">اعتبار تأیید قبلی به پایان رسیده؛ نیازمند بررسی مجدد</div>
                </div>
              </div>
            );
          }
          if (t.status === "PENDING") {
            return (
              <div key={t.kind} className="flex items-center gap-2.5 rounded-xl border px-3 py-2.5">
                <Clock3 className="h-4 w-4 text-muted-foreground shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold">{t.label}</div>
                  <div className="text-[10px] text-muted-foreground">در انتظار بررسی توسط کارشناسان</div>
                </div>
              </div>
            );
          }
          if (t.status === "NEEDS_MORE") {
            return (
              <div key={t.kind} className="flex items-center gap-2.5 rounded-xl border px-3 py-2.5">
                <FileCheck2 className="h-4 w-4 text-muted-foreground shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold">{t.label}</div>
                  <div className="text-[10px] text-muted-foreground">در انتظار تکمیل مدارک توسط ثبت‌کننده</div>
                </div>
              </div>
            );
          }
          // REJECTED — do not advertise; show as neutral "not available"
          return (
            <div key={t.kind} className="flex items-center gap-2.5 rounded-xl border border-dashed px-3 py-2.5">
              <ShieldAlert className="h-4 w-4 text-muted-foreground/60" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-muted-foreground">{t.label}</div>
                <div className="text-[10px] text-muted-foreground/70">درخواست ثبت‌شده تأیید نشده است</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
