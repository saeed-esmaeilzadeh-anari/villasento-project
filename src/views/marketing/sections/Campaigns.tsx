"use client";

/** زیربخش «کمپین‌ها» — ایجاد، پیش‌نمایش گیرندگان، صف، تأیید صریح، چرخه عمر. */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/site/misc";
import { cn } from "@/lib/utils";
import { JalaliDateTimePicker } from "@/components/site/JalaliDateTimePicker";
import {
  Send, Plus, Eye, Users, ClipboardCheck, Play, Pause, Square, ShieldCheck, BarChart3,
  MoreHorizontal, AlertTriangle, RefreshCcw,
} from "lucide-react";
import type { CampaignRow, TemplateRow, Eligibility, CampaignReport } from "../types";

const CAMP_STATUS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "پیش‌نویس", cls: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  SCHEDULED: { label: "زمان‌بندی‌شده", cls: "bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300" },
  RUNNING: { label: "در حال ارسال", cls: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" },
  PAUSED: { label: "متوقف", cls: "bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300" },
  COMPLETED: { label: "تکمیل", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
  CANCELLED: { label: "لغو شده", cls: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" },
  FAILED: { label: "ناموفق", cls: "bg-rose-200 text-rose-800" },
};

const CHANNEL_LABELS: Record<string, string> = { SMS: "پیامک", TELEGRAM: "تلگرام", BALE: "بله", WHATSAPP: "واتساپ" };

const EXCLUDE_LABELS: Record<string, string> = {
  NO_CONSENT: "بدون رضایت", SUPPRESSED: "انسداد سراسری", FREQUENCY_CAP: "سقف ارسال روزانه",
  BLOCKED: "مسدود", UNSUBSCRIBED: "لغو اشتراک", DUPLICATE: "تکراری",
};

export function CampaignsSection({ isSuper = false }: { isSuper?: boolean }) {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CampaignRow | null>(null);
  const [form, setForm] = useState({ name: "", templateId: "", channels: ["SMS"] as string[], city: "", scheduledAt: null as string | null });

  const query = useQuery({
    queryKey: ["marketing-campaigns"],
    queryFn: () => api.get<{ campaigns: CampaignRow[]; templates: TemplateRow[] }>("/api/admin/marketing?view=campaigns"),
  });
  const { data, isLoading } = query;
  const queryError = query.isError && query.error instanceof Error ? query.error.message : "خطای نامشخص در دریافت کمپین‌ها";

  const eligibility = useQuery({
    queryKey: ["marketing-eligibility", previewId],
    queryFn: () => api.get<Eligibility>(`/api/admin/marketing?view=campaign-eligibility&id=${previewId}`),
    enabled: !!previewId,
  });

  const report = useQuery({
    queryKey: ["marketing-report", reportId],
    queryFn: () => api.get<CampaignReport>(`/api/admin/marketing?view=campaign&id=${reportId}`),
    enabled: !!reportId,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["marketing-campaigns"] });

  const create = useMutation({
    mutationFn: () => api.post("/api/admin/marketing", {
      action: "campaign.create",
      data: {
        name: form.name,
        templateId: form.templateId,
        channels: form.channels,
        audienceFilter: { city: form.city || undefined },
        scheduledAt: form.scheduledAt,
      },
    }),
    onSuccess: () => { toast.success("کمپین ایجاد شد — گیرندگان و تأیید مدیر ارشد لازم است"); setCreateOpen(false); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const act = useMutation({
    mutationFn: (p: { action: string; id: string }) => api.post<unknown>("/api/admin/marketing", { action: p.action, id: p.id }),
    onSuccess: (_r, p) => {
      const msgs: Record<string, string> = {
        "campaign.resolve": "گیرندگان واجد تعیین شدند",
        "campaign.buildQueue": "صف پیام ساخته شد (هنوز نیازمند تأیید ارسال)",
        "campaign.approve": "کمپین تأیید و فعال شد",
        "campaign.pause": "کمپین متوقف شد",
        "campaign.resume": "کمپین ادامه یافت",
        "campaign.cancel": "کمپین لغو و پیام‌های در انتظار لغو شدند",
      };
      toast.success(msgs[p.action] ?? "انجام شد");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border bg-card p-4">
        <div>
          <h3 className="text-sm font-bold">کمپین‌های بازاریابی رضایت‌محور</h3>
          <p className="mt-1 text-[11px] text-muted-foreground">
            چرخه: ایجاد → تعیین گیرندگان واجد → ساخت صف → تأیید صریح مدیر ارشد → ارسال با سهمیه و ساعات سکوت.
          </p>
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" /> کمپین جدید</Button>
      </div>

      {/* چهار وضعیت مستقل: Loading / Error / Empty (فقط روی موفقیت) / Success */}
      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : query.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" role="alert">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">دریافت کمپین‌ها ناموفق بود</p>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">{queryError}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
              <RefreshCcw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} /> تلاش مجدد
            </Button>
          </div>
        </div>
      ) : !data || data.campaigns.length === 0 ? (
        <EmptyState icon={<Send className="h-6 w-6" />} title="کمپینی وجود ندارد" desc="نخستین کمپین رضایت‌محور خود را بسازید" />
      ) : (
        <ul className="space-y-3">
          {data.campaigns.map((c) => (
            <li key={c.id} className="rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black">{c.name}</span>
                    <Badge variant="outline" className={cn("text-[10px]", CAMP_STATUS[c.status]?.cls)}>{CAMP_STATUS[c.status]?.label ?? c.status}</Badge>
                    {c.approved
                      ? <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"><ShieldCheck className="mr-1 h-3 w-3" /> تأییدشده</Badge>
                      : <Badge variant="secondary">بدون تأیید ارسال</Badge>}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                    <span>قالب: {c.template.name}</span>
                    <span>کانال‌ها: {c.channels.map((ch) => CHANNEL_LABELS[ch] ?? ch).join("، ")}</span>
                    {c.scheduledAt && <span>زمان‌بندی: {faDateTime(c.scheduledAt.slice(0, 16).replace("T", " "))}</span>}
                    <span>واجد: {faNum(c.eligibleCount)}</span>
                    <span>مستثنا: {faNum(c.excludedCount)}</span>
                    <span>صف: {faNum(c.queuedCount)}</span>
                    {/* فقط شاخص‌هایی که Backend مستقل ارائه می‌کند نمایش داده می‌شوند؛
                        ارسال واقعی و DEMO شاخص مجزایی ندارد و عددی جعل نمی‌شود */}
                    <span>ارسال ثبت‌شده در صف (شامل DEMO): {faNum(c.sentCount)}</span>
                    <span>ناموفق: {faNum(c.failedCount)}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => act.mutate({ action: "campaign.resolve", id: c.id })} disabled={act.isPending}><Users className="h-3.5 w-3.5" /> تعیین گیرندگان</Button>
                  <Button size="sm" variant="outline" onClick={() => act.mutate({ action: "campaign.buildQueue", id: c.id })} disabled={act.isPending}><ClipboardCheck className="h-3.5 w-3.5" /> ساخت صف</Button>
                  {!c.approved && (
                    isSuper ? (
                      <Button size="sm" onClick={() => act.mutate({ action: "campaign.approve", id: c.id })} disabled={act.isPending}><Play className="h-3.5 w-3.5" /> تأیید ارسال</Button>
                    ) : (
                      <Button size="sm" variant="outline" disabled title="تأیید ارسال فقط توسط مدیر ارشد (SUPER_ADMIN) مجاز است"><Play className="h-3.5 w-3.5" /> تأیید ارسال</Button>
                    )
                  )}
                  {c.status === "RUNNING" && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ action: "campaign.pause", id: c.id })}><Pause className="h-3.5 w-3.5" /> توقف</Button>}
                  {c.status === "PAUSED" && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ action: "campaign.resume", id: c.id })}><Play className="h-3.5 w-3.5" /> ادامه</Button>}
                  {!['COMPLETED', 'CANCELLED'].includes(c.status) && (
                    <Button size="sm" variant="destructive" disabled={act.isPending} onClick={() => setCancelTarget(c)}><Square className="h-3.5 w-3.5" /> لغو</Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="ghost" aria-label="عملیات بیشتر کمپین"><MoreHorizontal className="h-3.5 w-3.5" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem onClick={() => setPreviewId(c.id)}>
                        <Eye className="h-3.5 w-3.5" /> پیش‌نمایش گیرندگان
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setReportId(c.id)}>
                        <BarChart3 className="h-3.5 w-3.5" /> گزارش ارسال
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* تأیید لغو کمپین — جایگزین confirm مرورگر */}
      <AlertDialog open={!!cancelTarget} onOpenChange={(v) => !v && setCancelTarget(null)}>
        <AlertDialogContent dir="rtl" className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-destructive" /> لغو کمپین</AlertDialogTitle>
            <AlertDialogDescription>
              کمپین «{cancelTarget?.name}» و همه پیام‌های در انتظار ارسال آن لغو می‌شوند. این عملیات قابل بازگشت نیست.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (cancelTarget) act.mutate({ action: "campaign.cancel", id: cancelTarget.id });
                setCancelTarget(null);
              }}
            >
              {act.isPending ? "در حال لغو…" : "لغو کمپین"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>کمپین جدید</DialogTitle>
            <DialogDescription>گیرندگان فقط از بین سرنخ‌های «رضایت داده» انتخاب می‌شوند؛ لغو اشتراک و انسداد خودکار مستثنا می‌شوند.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div><Label htmlFor="cp-name">نام کمپین *</Label><Input id="cp-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="مثلاً دعوت مالکان باغ ویلا مشهد — بهمن" /></div>
            <div>
              <Label>قالب پیام *</Label>
              <Select value={form.templateId} onValueChange={(v) => setForm((f) => ({ ...f, templateId: v }))}>
                <SelectTrigger><SelectValue placeholder="انتخاب قالب" /></SelectTrigger>
                <SelectContent>
                  {(data?.templates ?? []).filter((t) => t.enabled).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>کانال‌ها</Label>
              <div className="flex flex-wrap gap-4 pt-1">
                {["SMS", "TELEGRAM", "BALE"].map((ch) => (
                  <label key={ch} className="flex items-center gap-1.5 text-sm">
                    <Checkbox checked={form.channels.includes(ch)} onCheckedChange={(v) => setForm((f) => ({ ...f, channels: v ? [...f.channels, ch] : f.channels.filter((c) => c !== ch) }))} />
                    {CHANNEL_LABELS[ch]}
                  </label>
                ))}
              </div>
            </div>
            <div><Label htmlFor="cp-city">فیلتر شهر (اختیاری)</Label><Input id="cp-city" value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} placeholder="مشهد" /></div>
            <div>
              <Label>زمان‌بندی (اختیاری — تهران)</Label>
              <JalaliDateTimePicker value={form.scheduledAt ?? ""} onChange={(v) => setForm((f) => ({ ...f, scheduledAt: v || null }))} label="" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button onClick={() => create.mutate()} disabled={create.isPending || !form.name || !form.templateId}>ایجاد کمپین</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* eligibility preview */}
      <Dialog open={!!previewId} onOpenChange={(o) => !o && setPreviewId(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>پیش‌نمایش گیرندگان واجد</DialogTitle>
            <DialogDescription>نتایج زنده از قواعد رضایت/انسداد/سقف ارسال — قبل از ساخت صف</DialogDescription>
          </DialogHeader>
          {eligibility.isLoading || !eligibility.data ? (
            <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border p-3 text-center"><div className="text-2xl font-black">{faNum(eligibility.data.audienceSize)}</div><div className="text-[11px] text-muted-foreground">جمع مخاطب بر اساس فیلتر</div></div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center dark:border-emerald-900 dark:bg-emerald-950/30"><div className="text-2xl font-black text-emerald-600">{faNum(eligibility.data.eligible)}</div><div className="text-[11px] text-muted-foreground">واجد ارسال</div></div>
              </div>
              {Object.keys(eligibility.data.excluded).length > 0 && (
                <div className="rounded-xl border p-3">
                  <h4 className="mb-2 text-xs font-bold">مستثناها (با دلیل)</h4>
                  <ul className="space-y-1 text-xs">
                    {Object.entries(eligibility.data.excluded).map(([k, v]) => (
                      <li key={k} className="flex justify-between"><span>{EXCLUDE_LABELS[k] ?? k}</span><span className="tabular-nums text-muted-foreground">{faNum(v)}</span></li>
                    ))}
                  </ul>
                </div>
              )}
              {eligibility.data.sampleEligible.length > 0 && (
                <div className="rounded-xl border p-3">
                  <h4 className="mb-2 text-xs font-bold">نمونه (شماره‌ها ماسک‌شده)</h4>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {eligibility.data.sampleEligible.slice(0, 8).map((s) => (
                      <li key={s.id} className="flex justify-between"><span dir="ltr">{s.phoneMasked}</span><span>{s.fullName ?? s.city ?? "—"}</span></li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* delivery report */}
      <Dialog open={!!reportId} onOpenChange={(o) => !o && setReportId(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>گزارش ارسال کمپین</DialogTitle>
            <DialogDescription>وضعیت داخلی صف از تحویل واقعی ارائه‌دهنده تفکیک شده است — «در صف» هرگز «تحویل‌شده» شمرده نمی‌شود.</DialogDescription>
          </DialogHeader>
          {report.isLoading || !report.data ? (
            <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.entries(report.data.delivery.internalStatuses).map(([k, v]) => (
                  <div key={k} className="rounded-xl border p-2.5 text-center"><div className="font-black">{faNum(v)}</div><div className="text-[10px] text-muted-foreground">{k}</div></div>
                ))}
                <div className="rounded-xl border border-emerald-200 p-2.5 text-center dark:border-emerald-900"><div className="font-black text-emerald-600">{faNum(report.data.delivery.providerConfirmedDelivered)}</div><div className="text-[10px] text-muted-foreground">تحویل تأییدشده</div></div>
              </div>
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-xs">
                  <thead><tr className="border-b bg-muted/40 text-muted-foreground"><th className="p-2 text-right">گیرنده</th><th className="p-2 text-right">کانال</th><th className="p-2 text-right">ارائه‌دهنده</th><th className="p-2 text-right">وضعیت</th><th className="p-2 text-right">تلاش</th><th className="p-2 text-right">خطا</th></tr></thead>
                  <tbody>
                    {report.data.messages.map((m) => (
                      <tr key={m.id} className="border-b last:border-0">
                        <td className="p-2 tabular-nums" dir="ltr">{m.toMask}</td>
                        <td className="p-2">{m.channel}</td>
                        <td className="p-2">{m.provider}</td>
                        <td className="p-2 font-bold">{m.status}{m.providerStatus ? <span className="block text-[10px] text-muted-foreground" dir="ltr">{m.providerStatus}</span> : null}</td>
                        <td className="p-2">{faNum(m.attempts)}</td>
                        <td className="p-2 text-rose-600" dir="ltr">{m.lastError?.slice(0, 60) ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
