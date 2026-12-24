"use client";

/**
 * زیربخش «منابع جذب» — تفکیک کانال‌های ورودی + پایش فرصت‌های دیوار
 * (فقط بررسی انسانی؛ بدون برداشت شماره، بدون پیام خودکار).
 */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, StatCard } from "@/components/site/misc";
import { cn } from "@/lib/utils";
import {
  DatabaseZap, Plus, ExternalLink, Eye, XCircle, ShieldCheck, Globe, ListChecks,
} from "lucide-react";
import type { Overview, OpportunityRow } from "../types";

const OPPORTUNITY_CATEGORIES = [
  "اجاره باغ ویلا در مشهد",
  "اجاره روزانه باغ ویلا مشهد",
  "اجاره ویلای استخردار مشهد",
  "اجاره باغ در شاهنامه مشهد",
  "اجاره باغ ویلا در جاده سنتو",
  "اجاره ویلا در طرقبه و شاندیز",
];

const OPP_STATUS: Record<string, { label: string; cls: string }> = {
  NEW: { label: "جدید", cls: "bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300" },
  REVIEWED: { label: "بررسی‌شده", cls: "bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300" },
  CONTACTED_WITH_CONSENT: { label: "تماس با رضایت", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
  REJECTED: { label: "رد شده", cls: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" },
  IRRELEVANT: { label: "نامرتبط", cls: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
};

export function SourcesSection() {
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ externalUrl: "", title: "", district: "", category: "ALL", priceRaw: "", note: "" });

  const overview = useQuery({
    queryKey: ["marketing-overview"],
    queryFn: () => api.get<Overview>("/api/admin/marketing?view=overview"),
  });

  const opps = useQuery({
    queryKey: ["marketing-opportunities"],
    queryFn: () => api.get<{ items: OpportunityRow[]; total: number }>(`/api/admin/marketing?view=opportunities`),
  });

  const sourceStatus = useQuery({
    queryKey: ["marketing-opportunity-source"],
    queryFn: () => api.get<{ enabled: boolean; note: string; phoneHarvesting: string }>(`/api/admin/marketing?view=opportunity-source`),
  });

  const addOpp = useMutation({
    mutationFn: () => api.post("/api/admin/marketing", {
      action: "opportunity.add",
      data: {
        externalUrl: form.externalUrl,
        title: form.title || null,
        district: form.district || null,
        category: form.category === "ALL" ? null : form.category,
        priceRaw: form.priceRaw || null,
        sourceKind: "MANUAL",
        meta: { note: form.note || undefined },
      },
    }),
    onSuccess: () => { toast.success("فرصت برای بررسی انسانی ثبت شد"); setAddOpen(false); setForm({ externalUrl: "", title: "", district: "", category: "ALL", priceRaw: "", note: "" }); qc.invalidateQueries({ queryKey: ["marketing-opportunities"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewOpp = useMutation({
    mutationFn: (p: { id: string; action: string }) =>
      api.post("/api/admin/marketing", { action: "opportunity.review", id: p.id, data: { action: p.action } }),
    onSuccess: () => { toast.success("بررسی ثبت شد"); qc.invalidateQueries({ queryKey: ["marketing-opportunities"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const bySource = Object.entries(overview.data?.leads.bySource ?? {});
  const total = overview.data?.leads.total ?? 0;

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border bg-card p-4">
        <h3 className="mb-1 text-sm font-bold">منابع ورود سرنخ‌ها</h3>
        <p className="mb-3 text-[11px] text-muted-foreground">هر سرنخ فقط از کانال‌های رضایت‌محور وارد می‌شود.</p>
        {bySource.length === 0 ? <EmptyState icon={<DatabaseZap className="h-6 w-6" />} title="هنوز سرنخی ثبت نشده" /> : (
          <div className="space-y-2">
            {bySource.map(([k, v]) => (
              <div key={k} className="flex items-center gap-3">
                <span className="w-36 shrink-0 text-xs font-bold">{k}</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary/70" style={{ width: `${total ? Math.round((v / total) * 100) : 0}%` }} />
                </div>
                <span className="w-12 text-left text-xs tabular-nums text-muted-foreground">{faNum(v)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">پایش فرصت‌های دیوار (بررسی انسانی)</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              فقط لینک رسمی آگهی و متادیتای غیرحساس برای اولویت‌بندی ذخیره می‌شود؛ هیچ شماره‌ای برداشت یا ذخیره نمی‌شود و هیچ پیامی خودکار ارسال نمی‌گردد. تماس فقط پس از ورود خودِ مالک از مسیر رضایت‌دار ممکن است.
            </p>
          </div>
          <Button size="sm" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> ثبت فرصت</Button>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
          <Badge variant={sourceStatus.data?.enabled ? "default" : "secondary"}>
            {sourceStatus.data?.enabled ? "منبع API مجاز فعال" : "منبع مجاز غیرفعال"}
          </Badge>
          <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3 w-3" /> برداشت شماره: ساختاری مسدود ({sourceStatus.data?.phoneHarvesting ?? "STRUCTURALLY_BLOCKED"})</span>
        </div>

        {opps.isLoading ? (
          <div className="mt-3 space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
        ) : !opps.data || opps.data.items.length === 0 ? (
          <EmptyState icon={<Globe className="h-6 w-6" />} title="فرصتی ثبت نشده" desc="لینک آگهی‌های مرتبط را برای بررسی انسانی اضافه کنید" />
        ) : (
          <ul className="mt-3 space-y-2">
            {opps.data.items.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <a href={o.externalUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline">
                      آگهی <ExternalLink className="h-3 w-3" />
                    </a>
                    <Badge variant="outline" className={cn("text-[10px]", OPP_STATUS[o.status]?.cls)}>{OPP_STATUS[o.status]?.label ?? o.status}</Badge>
                    {o.category && <span className="text-[10px] text-muted-foreground">{o.category}</span>}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground">
                    {o.title ?? "بدون عنوان"} {o.district ? `— ${o.district}` : ""} {o.priceRaw ? `— ${o.priceRaw}` : ""}
                  </div>
                  {o.matchedKeywords && <div className="text-[10px] text-muted-foreground">کلیدواژه‌ها: {o.matchedKeywords}</div>}
                </div>
                <div className="flex gap-1.5">
                  {o.status === "NEW" && <>
                    <Button size="sm" variant="outline" onClick={() => reviewOpp.mutate({ id: o.id, action: "REVIEWED" })}><Eye className="h-3.5 w-3.5" /> بررسی شد</Button>
                    <Button size="sm" variant="ghost" onClick={() => reviewOpp.mutate({ id: o.id, action: "IRRELEVANT" })}><XCircle className="h-3.5 w-3.5" /> نامرتبط</Button>
                    <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => reviewOpp.mutate({ id: o.id, action: "REJECTED" })}>رد</Button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard title="کل فرصت‌ها" value={opps.data?.total ?? 0} icon={<ListChecks className="h-5 w-5" />} hint="فقط برای بررسی انسانی" />
        <StatCard title="منبع دستی فعال" value="بله" icon={<ShieldCheck className="h-5 w-5" />} tone="primary" hint="بدون اسکرپ، بدون دور زدن محدودیت" />
        <StatCard title="پیام خودکار" value="غیرفعال" icon={<XCircle className="h-5 w-5" />} tone="danger" hint="تماس فقط با رضایت مستند" />
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>ثبت فرصت برای بررسی انسانی</DialogTitle>
            <DialogDescription>فقط لینک https://divar.ir/v/… پذیرفته می‌شود. عنوان/متادیتای حساس مانند شماره تماس ذخیره نمی‌شود.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div><Label htmlFor="op-url">لینک آگهی دیوار *</Label><Input id="op-url" dir="ltr" value={form.externalUrl} onChange={(e) => setForm((f) => ({ ...f, externalUrl: e.target.value }))} placeholder="https://divar.ir/v/…" /></div>
            <div><Label htmlFor="op-title">عنوان آگهی</Label><Input id="op-title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="op-d">منطقه</Label><Input id="op-d" value={form.district} onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))} placeholder="طرقبه / شاندیز / سنتو" /></div>
              <div><Label htmlFor="op-p">قیمت (متن)</Label><Input id="op-p" value={form.priceRaw} onChange={(e) => setForm((f) => ({ ...f, priceRaw: e.target.value }))} /></div>
            </div>
            <div>
              <Label>دسته پژوهش</Label>
              <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">خودکار (بر اساس کلیدواژه)</SelectItem>
                  {OPPORTUNITY_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label htmlFor="op-n">یادداشت</Label><Input id="op-n" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>انصراف</Button>
            <Button onClick={() => addOpp.mutate()} disabled={addOpp.isPending || !form.externalUrl}>ثبت</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
