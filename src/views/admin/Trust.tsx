"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Link } from "@/lib/router";
import { faNum, faDateTime } from "@/lib/fa";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/site/misc";
import { ShieldCheck, ShieldAlert, FileWarning, TriangleAlert, ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

/**
 * Admin workspace (Phase 1): verification requests + anti-fraud risk signals.
 * Signals are review hints with their own numbers — no automatic takedowns.
 */

type VerificationRow = {
  id: string;
  kind: string;
  kindLabel: string;
  status: string;
  statusLabel: string;
  evidenceUrl: string | null;
  note: string | null;
  reviewedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
  reviewerName: string | null;
  updatedAt: string;
  createdAt: string;
  property: {
    id: string; code: string; title: string; status: string;
    hostName: string | null; hostPhone: string | null; hostVerified: boolean;
    agentName: string | null; agencyName: string | null; agentActive: boolean | null;
    openReports: number;
  };
};

type SignalRow = {
  property: {
    id: string; code: string; title: string; status: string;
    hostName: string | null; salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
    landArea: number | null; buildArea: number | null;
  };
  signals: { type: string; label: string; detail: string; severity: "LOW" | "MEDIUM" | "HIGH" }[];
};

const STATUS_FILTERS = [
  { key: "PENDING", label: "در انتظار بررسی" },
  { key: "VERIFIED", label: "تأییدشده" },
  { key: "NEEDS_MORE", label: "نیازمند مدارک" },
  { key: "REJECTED", label: "ردشده" },
  { key: "ALL", label: "همه" },
];

const STATUS_COLORS: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  VERIFIED: "bg-teal-600 text-white border-teal-600",
  NEEDS_MORE: "bg-sky-100 text-sky-800 border-sky-200",
  REJECTED: "bg-red-100 text-red-700 border-red-200",
};

export function TrustSection() {
  return (
    <div className="space-y-5">
      <div className="rounded-2xl border bg-card p-5">
        <h2 className="font-black text-sm flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-teal-600" /> اعتبارسنجی و نشانه‌های ریسک</h2>
        <p className="text-xs text-muted-foreground mt-1 leading-5">
          هر نوع اعتبارسنجی فرآیند بررسی مستقل خودش را دارد و با دیگران قابل جابه‌جایی نیست. نشانه‌های ریسک صرفاً برای «بررسی انسانی» تولید می‌شوند و هرگز به‌تنهایی دلیل حذف آگهی نیستند.
        </p>
      </div>
      <VerificationsPanel />
      <RiskPanel />
    </div>
  );
}

function VerificationsPanel() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("PENDING");
  const [decision, setDecision] = useState<{ row: VerificationRow; action: "verify" | "reject" | "request-docs" } | null>(null);
  const [note, setNote] = useState("");

  const query = useQuery({
    queryKey: ["admin-verifications", status],
    queryFn: () => api.get<{ items: VerificationRow[] }>(`/api/admin/verifications?status=${status}`),
  });

  const actM = useMutation({
    mutationFn: (p: { id: string; action: string; reason?: string }) =>
      api.post("/api/admin/verifications", p),
    onSuccess: (_res, p) => {
      toast.success(
        p.action === "verify" ? "اعتبارسنجی تأیید شد" :
        p.action === "reject" ? "درخواست رد شد" :
        "پیام تکمیل مدارک ارسال شد"
      );
      setDecision(null);
      setNote("");
      qc.invalidateQueries({ queryKey: ["admin-verifications"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const items = query.data?.items ?? [];

  return (
    <div className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h3 className="font-black text-sm ml-auto">درخواست‌های اعتبارسنجی</h3>
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setStatus(f.key)}
            className={cn(
              "rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors",
              status === f.key ? "bg-primary text-primary-foreground" : "border bg-card hover:bg-muted"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {query.isLoading && <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>}

      {!query.isLoading && items.length === 0 && (
        <EmptyState icon={<ShieldCheck className="h-8 w-8" />} title="درخواستی با این وضعیت وجود ندارد" />
      )}

      <div className="space-y-3">
        {items.map((r) => (
          <div key={r.id} className="rounded-xl border p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={cn("text-[10px] border", STATUS_COLORS[r.status])}>{r.expired ? `${r.statusLabel} (منقضی)` : r.statusLabel}</Badge>
              <span className="text-xs font-bold">{r.kindLabel}</span>
              <span className="text-[10px] text-muted-foreground">کد آگهی: {r.property.code}</span>
              {r.property.openReports > 0 && (
                <Badge className="bg-red-50 text-red-700 border-red-200 text-[10px]"><ShieldAlert className="h-3 w-3 inline" /> {faNum(r.property.openReports)} گزارش باز</Badge>
              )}
              <span className="text-[10px] text-muted-foreground ml-auto">آخرین تغییر: {faDateTime(r.updatedAt)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[11px] text-muted-foreground">
              <Link to={`/property/${r.property.id}`} className="font-bold text-foreground hover:text-primary line-clamp-1 max-w-xs inline-flex items-center">
                {r.property.title} <ChevronLeft className="h-3 w-3" />
              </Link>
              <span>ثبت‌کننده: {r.property.hostName ?? r.property.hostPhone ?? "—"}{r.property.hostVerified ? " (هویت تأییدشده)" : ""}</span>
              {r.property.agentName && <span>مشاور: {r.property.agentName}{r.property.agencyName ? ` — ${r.property.agencyName}` : ""}</span>}
              {r.evidenceUrl && (
                <a href={r.evidenceUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">
                  <FileWarning className="h-3 w-3" /> مشاهده مدرک پیوستی
                </a>
              )}
              {r.reviewerName && <span>بررسی‌کننده: {r.reviewerName}{r.reviewedAt ? ` — ${faDateTime(r.reviewedAt)}` : ""}</span>}
              {r.expiresAt && <span>اعتبار تا: {faDateTime(r.expiresAt)}</span>}
            </div>
            {r.note && <p className="text-[11px] text-muted-foreground bg-muted rounded-lg px-2.5 py-1.5 mt-2 leading-5">یادداشت: {r.note}</p>}

            <div className="flex flex-wrap gap-2 mt-3">
              {r.status !== "VERIFIED" && (
                <Button size="sm" onClick={() => setDecision({ row: r, action: "verify" })}>
                  <ShieldCheck className="h-3.5 w-3.5" /> تأیید
                </Button>
              )}
              {r.status !== "REJECTED" && (
                <Button size="sm" variant="destructive" onClick={() => setDecision({ row: r, action: "reject" })}>
                  <ShieldAlert className="h-3.5 w-3.5" /> رد
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setDecision({ row: r, action: "request-docs" })}>
                <FileWarning className="h-3.5 w-3.5" /> درخواست مدارک بیشتر
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Dialog open={!!decision} onOpenChange={(v) => (!v ? setDecision(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decision?.action === "verify" ? "تأیید اعتبارسنجی" : decision?.action === "reject" ? "رد درخواست اعتبارسنجی" : "درخواست مدارک بیشتر"}
            </DialogTitle>
            <DialogDescription>
              {decision?.row.kindLabel} — {decision?.row.property.title} ({decision?.row.property.code})
              {decision?.action === "verify" && " تأیید در صفحه ملک نمایش داده می‌شود. برای «تأیید اخیر موجودی» اعتبار ۳۰ روزه پیش‌فرض است."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="trust-note">یادداشت (به مالک نمایش داده می‌شود در حالت رد/نیازمند مدارک)</Label>
              <Textarea id="trust-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً: تصویر سند واضح نیست؛ نسخه خواناتر بارگذاری کنید." className="mt-1.5 min-h-20" />
            </div>
            <div className="flex gap-2 justify-start">
              <Button
                disabled={actM.isPending}
                onClick={() => decision && actM.mutate({ id: decision.row.id, action: decision.action, reason: note.trim() || undefined })}
              >
                ثبت و اطلاع‌رسانی
              </Button>
              <Button variant="outline" onClick={() => setDecision(null)}>انصراف</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RiskPanel() {
  const query = useQuery({
    queryKey: ["admin-signals"],
    queryFn: () => api.get<{ items: SignalRow[]; scanned: number }>("/api/admin/signals?limit=60"),
    staleTime: 60_000,
  });

  const items = query.data?.items ?? [];

  return (
    <div className="rounded-2xl border bg-card p-5">
      <div className="flex items-center justify-between mb-1">
        <h3 className="font-black text-sm flex items-center gap-2"><TriangleAlert className="h-4 w-4 text-amber-600" /> نشانه‌های ریسک (ضدتقلب)</h3>
        {query.data && <span className="text-[10px] text-muted-foreground">بررسی {faNum(query.data.scanned)} آگهی</span>}
      </div>
      <p className="text-[11px] text-muted-foreground leading-5 mb-4">
        این فهرست صرفاً «سیگنال بازبینی» است؛ تصمیم نهایی با بررسی انسانی مدیر است.
      </p>

      {query.isLoading && <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 rounded-xl" />)}</div>}

      {!query.isLoading && items.length === 0 && (
        <EmptyState icon={<ShieldCheck className="h-8 w-8" />} title="نشانه‌ی پرخطری یافت نشد" desc="الگوهای تکرار/قیمت مشکوک/گزارش باز در آگهی‌های فعلی دیده نشد." />
      )}

      <div className="space-y-3">
        {items.map((it) => (
          <div key={it.property.id} className="rounded-xl border p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold">{it.property.title}</span>
              <span className="text-[10px] text-muted-foreground">کد: {it.property.code}</span>
              <span className="text-[10px] text-muted-foreground">{it.property.hostName ?? "—"}</span>
              <Link to={`/property/${it.property.id}`} className="text-[10px] text-primary hover:underline ml-auto inline-flex items-center">
                مشاهده ملک <ChevronLeft className="h-3 w-3" />
              </Link>
            </div>
            <div className="flex flex-wrap gap-2 mt-2">
              {it.signals.map((s, i) => (
                <span
                  key={`${s.type}-${i}`}
                  title={s.detail}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold",
                    s.severity === "HIGH" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"
                  )}
                >
                  {s.severity === "HIGH" ? <ShieldAlert className="h-3 w-3" /> : <TriangleAlert className="h-3 w-3" />}
                  {s.label}: {s.detail}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
