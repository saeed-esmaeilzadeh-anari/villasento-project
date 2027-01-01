"use client";

/** زیربخش «سرنخ‌ها» — جدول CRM با فیلتر پیشرفته، جزئیات، ورود CSV و خروجی. */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/site/misc";
import { cn } from "@/lib/utils";
import {
  Users, Plus, Search, ChevronRight, ChevronLeft, Download, Upload, Phone,
  ShieldCheck, ShieldX, History, MessageSquare, Eye,
} from "lucide-react";
import type { LeadRow, LeadsResponse, LeadDetail } from "../types";

const STATUS_LABELS: Record<string, string> = {
  NEW: "جدید", PENDING_REVIEW: "در انتظار بررسی", CONSENT_REQUIRED: "نیازمند رضایت",
  QUALIFIED: "واجد شرایط", CONTACT_APPROVED: "تماس تأیید شده", MESSAGE_QUEUED: "پیام در صف",
  MESSAGE_SENT: "پیام ارسال شده", RESPONDED: "پاسخ داده", CONVERTED: "تبدیل به آگهی",
  UNSUBSCRIBED: "لغو اشتراک", BLOCKED: "مسدود",
};

const STATUS_TONES: Record<string, string> = {
  NEW: "bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300",
  PENDING_REVIEW: "bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300",
  CONSENT_REQUIRED: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
  QUALIFIED: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
  CONTACT_APPROVED: "bg-teal-100 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300",
  MESSAGE_QUEUED: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300",
  MESSAGE_SENT: "bg-green-100 text-green-700 dark:bg-green-950/50 dark:text-green-300",
  RESPONDED: "bg-lime-100 text-lime-700 dark:bg-lime-950/50 dark:text-lime-300",
  CONVERTED: "bg-emerald-200 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200",
  UNSUBSCRIBED: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
  BLOCKED: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

const SOURCE_LABELS: Record<string, string> = {
  WEBSITE_FORM: "فرم وب‌سایت", OWNER_REGISTRATION: "ثبت‌نام مالک",
  SUBSCRIPTION_FORM: "فرم اشتراک", MANUAL: "ثبت دستی",
  CSV_IMPORT: "ورودی CSV", API_INTEGRATION: "یکپارچگی مجاز", OPPORTUNITY_REVIEW: "بررسی فرصت",
};

export function LeadsSection() {
  const qc = useQueryClient();
  const [filters, setFilters] = useState({ q: "", status: "ALL", source: "ALL", consent: "ALL", page: 1 });
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [form, setForm] = useState({ phone: "", fullName: "", city: "", propertyType: "", listingUrl: "", adminNotes: "" });
  const [csvText, setCsvText] = useState("");

  const query = new URLSearchParams({
    q: filters.q, status: filters.status, source: filters.source,
    consent: filters.consent, page: String(filters.page), pageSize: "20",
  }).toString();

  const { data, isLoading, error } = useQuery({
    queryKey: ["marketing-leads", query],
    queryFn: () => api.get<LeadsResponse>(`/api/admin/marketing?view=leads&${query}`),
  });

  const detail = useQuery({
    queryKey: ["marketing-lead", detailId],
    queryFn: () => api.get<LeadDetail>(`/api/admin/marketing?view=lead&id=${detailId}`),
    enabled: !!detailId,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["marketing-leads"] });
    qc.invalidateQueries({ queryKey: ["marketing-lead", detailId] });
  };

  const createLead = useMutation({
    mutationFn: () => api.post("/api/admin/marketing", { action: "lead.create", data: { ...form } }),
    onSuccess: () => { toast.success("سرنخ ثبت شد"); setCreateOpen(false); setForm({ phone: "", fullName: "", city: "", propertyType: "", listingUrl: "", adminNotes: "" }); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const leadAction = useMutation({
    mutationFn: (payload: { action: string; id: string; data?: Record<string, unknown> }) =>
      api.post("/api/admin/marketing", payload),
    onSuccess: (_d, payload) => {
      const messages: Record<string, string> = {
        "consent.grant": "رضایت با ذخیره مدارک ثبت شد",
        "consent.revoke": "لغو اشتراک و انسداد سراسری ثبت شد",
        "lead.update": "سرنخ به‌روزرسانی شد",
      };
      toast.success(messages[payload.action] ?? "انجام شد");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const importCsv = useMutation({
    mutationFn: () => api.post<{ created: number; duplicatesExisting: number; duplicatesInFile: number; invalidRows: unknown[]; consentGranted: number; consentSkipped: number }>("/api/admin/marketing", { action: "lead.import", data: { csv: csvText } }),
    onSuccess: (r) => {
      toast.success(`ورود CSV: ${faNum(r.created)} ایجاد، ${faNum(r.consentGranted)} رضایت مستند، ${faNum(r.consentSkipped)} نیازمند رضایت، ${faNum(r.duplicatesExisting + r.duplicatesInFile)} تکراری`);
      setImportOpen(false); setCsvText(""); invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-3">
        <div className="relative flex-1 min-w-52">
          <Search className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filters.q}
            onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value, page: 1 }))}
            placeholder="جستجوی نام، شماره یا یادداشت…"
            className="pr-9"
            aria-label="جستجوی سرنخ"
          />
        </div>
        <Select value={filters.status} onValueChange={(v) => setFilters((f) => ({ ...f, status: v, page: 1 }))}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">همه وضعیت‌ها</SelectItem>
            {Object.entries(STATUS_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filters.source} onValueChange={(v) => setFilters((f) => ({ ...f, source: v, page: 1 }))}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">همه منابع</SelectItem>
            {Object.entries(SOURCE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filters.consent} onValueChange={(v) => setFilters((f) => ({ ...f, consent: v, page: 1 }))}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">همه رضایت‌ها</SelectItem>
            <SelectItem value="GRANTED">رضایت داده</SelectItem>
            <SelectItem value="REVOKED">لغو کرده</SelectItem>
            <SelectItem value="UNKNOWN">نامشخص</SelectItem>
          </SelectContent>
        </Select>
        <Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" /> سرنخ جدید</Button>
        <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" /> ورود CSV</Button>
        <Button size="sm" variant="outline" asChild>
          <a href="/api/admin/marketing/export"><Download className="h-4 w-4" /> خروجی (ماسک)</a>
        </Button>
      </div>

      {/* table */}
      <div className="overflow-hidden rounded-2xl border bg-card">
        {isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : error || !data ? (
          <EmptyState icon={<Users className="h-6 w-6" />} title="خطا در دریافت سرنخ‌ها" />
        ) : data.items.length === 0 ? (
          <EmptyState icon={<Users className="h-6 w-6" />} title="سرنخی یافت نشد" desc="با فرم رضایت‌دار سایت یا ثبت دستی شروع کنید" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <th className="p-3 text-right font-bold">شماره (ماسک)</th>
                    <th className="p-3 text-right font-bold">نام</th>
                    <th className="p-3 text-right font-bold">شهر</th>
                    <th className="p-3 text-right font-bold">نوع ملک</th>
                    <th className="p-3 text-right font-bold">منبع</th>
                    <th className="p-3 text-right font-bold">وضعیت</th>
                    <th className="p-3 text-right font-bold">رضایت</th>
                    <th className="p-3 text-right font-bold">ثبت</th>
                    <th className="p-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((l) => (
                    <tr key={l.id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
                      <td className="p-3 font-bold tabular-nums" dir="ltr">{l.phoneMasked}</td>
                      <td className="p-3">{l.fullName ?? <span className="text-muted-foreground">—</span>}</td>
                      <td className="p-3">{l.city ?? "—"}</td>
                      <td className="p-3">{l.propertyType ?? "—"}</td>
                      <td className="p-3 text-xs text-muted-foreground">{SOURCE_LABELS[l.source] ?? l.source}</td>
                      <td className="p-3"><Badge variant="outline" className={cn("text-[11px]", STATUS_TONES[l.status])}>{STATUS_LABELS[l.status] ?? l.status}</Badge></td>
                      <td className="p-3">
                        <span className={cn("text-xs font-bold",
                          l.consentStatus === "GRANTED" ? "text-emerald-600" :
                          l.consentStatus === "REVOKED" ? "text-rose-600" : "text-muted-foreground")}>
                          {l.consentStatus === "GRANTED" ? "دارد" : l.consentStatus === "REVOKED" ? "لغو" : "نامشخص"}
                        </span>
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">{faDateTime(l.createdAt.slice(0, 10))}</td>
                      <td className="p-3">
                        <Button aria-label="مشاهده" size="sm" variant="ghost" onClick={() => setDetailId(l.id)}><Eye className="h-4 w-4" /></Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* pagination */}
            <div className="flex items-center justify-between p-3 text-xs text-muted-foreground">
              <span>مجموع: {faNum(data.total)} — صفحه {faNum(data.page)} از {faNum(Math.max(1, Math.ceil(data.total / data.pageSize)))}</span>
              <div className="flex gap-1.5">
                <Button aria-label="صفحه قبل" size="sm" variant="outline" disabled={data.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}><ChevronRight className="h-4 w-4" /></Button>
                <Button aria-label="صفحه بعد" size="sm" variant="outline" disabled={data.page >= Math.ceil(data.total / data.pageSize)} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}><ChevronLeft className="h-4 w-4" /></Button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>ثبت سرنخ جدید (دستی)</DialogTitle>
            <DialogDescription>شماره موبایل یکتاست؛ تکراری‌ها به‌صورت ساختاری رد می‌شوند. رضایت جداگانه ثبت می‌شود.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div><Label htmlFor="mk-phone">شماره موبایل *</Label><Input id="mk-phone" dir="ltr" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="09123456789" /></div>
            <div><Label htmlFor="mk-name">نام و نام خانوادگی</Label><Input id="mk-name" value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="mk-city">شهر</Label><Input id="mk-city" value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} placeholder="مشهد" /></div>
              <div><Label htmlFor="mk-pt">نوع ملک</Label><Input id="mk-pt" value={form.propertyType} onChange={(e) => setForm((f) => ({ ...f, propertyType: e.target.value }))} placeholder="باغ ویلا" /></div>
            </div>
            <div><Label htmlFor="mk-url">لینک آگهی (اختیاری)</Label><Input id="mk-url" dir="ltr" value={form.listingUrl} onChange={(e) => setForm((f) => ({ ...f, listingUrl: e.target.value }))} /></div>
            <div><Label htmlFor="mk-notes">یادداشت مدیر</Label><Textarea id="mk-notes" rows={3} value={form.adminNotes} onChange={(e) => setForm((f) => ({ ...f, adminNotes: e.target.value }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button onClick={() => createLead.mutate()} disabled={createLead.isPending || !form.phone}>ثبت سرنخ</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>ورود گروهی CSV (با اعتبارسنجی)</DialogTitle>
            <DialogDescription>
              ستون شماره الزامی است. رضایت فقط وقتی ثبت می‌شود که ستون «رضایت» مثبت باشد و ستون «منبع رضایت» مدرک داشته باشد؛ در غیر این صورت سرنخ با وضعیت «نیازمند رضایت» ثبت می‌شود و هرگز وارد صف ارسال نمی‌شود.
            </DialogDescription>
          </DialogHeader>
          <Textarea dir="ltr" rows={8} value={csvText} onChange={(e) => setCsvText(e.target.value)}
            placeholder={"phone,fullName,city,propertyType,رضایت,منبع رضایت\n09123456789,علی رضایی,مشهد,باغ ویلا,بله,فرم کاغذی نمایشگاه ۱۴۰۵"} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)}>انصراف</Button>
            <Button onClick={() => importCsv.mutate()} disabled={importCsv.isPending || csvText.trim().length < 10}>پردازش و ورود</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* detail dialog */}
      <Dialog open={!!detailId} onOpenChange={(o) => !o && setDetailId(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          {detail.isLoading || !detail.data ? (
            <div className="space-y-3 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : (
            <LeadDetailPanel detail={detail.data} onAction={(action, data) => leadAction.mutate({ action, id: detail.data.lead.id, data })} onUpdate={(patch) => leadAction.mutate({ action: "lead.update", id: detail.data.lead.id, data: patch })} pending={leadAction.isPending} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LeadDetailPanel({ detail, onAction, onUpdate, pending }: {
  detail: LeadDetail;
  onAction: (action: string, data?: Record<string, unknown>) => void;
  onUpdate: (patch: Record<string, unknown>) => void;
  pending: boolean;
}) {
  const l = detail.lead;
  const [notes, setNotes] = useState(l.adminNotes ?? "");

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Phone className="h-4 w-4" /> <span dir="ltr">{l.phoneMasked}</span>
          <Badge variant="outline" className={cn("text-[11px]", STATUS_TONES[l.status])}>{STATUS_LABELS[l.status] ?? l.status}</Badge>
        </DialogTitle>
        <DialogDescription>
          {l.fullName ?? "بدون نام"} — {l.city ?? "—"} / {l.propertyType ?? "—"} — منبع: {SOURCE_LABELS[l.source] ?? l.source}
          {detail.eligibleForMarketing
            ? <Badge className="mr-2 bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">واجد ارسال</Badge>
            : <Badge variant="secondary" className="mr-2 text-rose-600">بدون رضایت معتبر</Badge>}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="rounded-xl border p-3">
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold"><ShieldCheck className="h-3.5 w-3.5" /> رضایت بازاریابی</h4>
            <div className="text-xs text-muted-foreground">
              وضعیت: <b className={l.consentStatus === "GRANTED" ? "text-emerald-600" : "text-rose-600"}>
                {l.consentStatus === "GRANTED" ? "دارد" : l.consentStatus === "REVOKED" ? "لغو شده" : "نامشخص"}
              </b>
              {l.consentSource && <> — منبع: {l.consentSource}</>}
              {l.consentAt && <> — زمان: {faDateTime(l.consentAt.slice(0, 16).replace("T", " "))}</>}
              {l.consentVersion && <> — نسخه متن: {l.consentVersion}</>}
            </div>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => onAction("consent.grant", { evidence: "ثبت دستی با احراز تماس توسط مدیر" })} disabled={pending}>ثبت رضایت</Button>
              <Button size="sm" variant="destructive" onClick={() => onAction("consent.revoke")} disabled={pending}>لغو رضایت و انسداد</Button>
            </div>
          </div>

          <div className="rounded-xl border p-3">
            <h4 className="mb-2 text-xs font-bold">یادداشت مدیر و وضعیت</h4>
            <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <div className="mt-2 flex items-center gap-2">
              <Select value={l.status} onValueChange={(v) => onUpdate({ status: v })}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={() => onUpdate({ adminNotes: notes })} disabled={pending}>ذخیره یادداشت</Button>
            </div>
          </div>

          <div className="rounded-xl border p-3">
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold"><MessageSquare className="h-3.5 w-3.5" /> پیام‌های اخیر</h4>
            {l.messages.length === 0 ? <p className="text-xs text-muted-foreground">پیامی ثبت نشده</p> : (
              <ul className="space-y-1.5 text-xs">
                {l.messages.map((m) => (
                  <li key={m.id} className="flex items-center justify-between rounded-lg bg-muted/40 px-2 py-1.5">
                    <span>{m.channel} / {m.provider}</span>
                    <span dir="ltr">{m.status}{m.providerStatus ? ` · ${m.providerStatus}` : ""}</span>
                    <span className="text-muted-foreground">{m.sentAt ? faDateTime(m.sentAt.slice(0, 16).replace("T", " ")) : "—"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="rounded-xl border p-3">
          <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold"><History className="h-3.5 w-3.5" /> تایم‌لاین رویدادها</h4>
          {l.history.length === 0 ? <p className="text-xs text-muted-foreground">رویدادی ثبت نشده</p> : (
            <ol className="relative space-y-3 border-r pr-4 text-xs">
              {l.history.map((h) => (
                <li key={h.id} className="relative">
                  <span className="absolute -right-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary/60" />
                  <div className="font-bold">{HISTORY_LABELS[h.type] ?? h.type}</div>
                  <div className="text-muted-foreground">{faDateTime(h.createdAt.slice(0, 16).replace("T", " "))}</div>
                  {h.detail !== "{}" && <div className="mt-0.5 text-muted-foreground" dir="ltr">{h.detail.slice(0, 160)}</div>}
                </li>
              ))}
            </ol>
          )}
          <div className="mt-3 border-t pt-2 text-[11px] text-muted-foreground">
            دفتر رضایت: {faNum(l.consents.length)} رکورد — هر تغییر رضایت با منبع و نسخه متن ذخیره می‌شود.
          </div>
        </div>
      </div>
    </>
  );
}

const HISTORY_LABELS: Record<string, string> = {
  CREATED: "ایجاد سرنخ", STATUS_CHANGED: "تغییر وضعیت", NOTE: "یادداشت",
  CONSENT_GRANTED: "رضایت ثبت شد", CONSENT_REVOKED: "رضایت لغو شد",
  UNSUBSCRIBED: "لغو اشتراک", MESSAGE_QUEUED: "پیام در صف",
  MESSAGE_SENT: "پیام ارسال شد", MESSAGE_FAILED: "ارسال ناموفق",
  REPLY: "پاسخ دریافت شد", IMPORTED: "ورود از CSV", QUALIFIED: "واجد شد",
  CONVERTED: "تبدیل به آگهی", BLOCKED: "مسدود شد",
};
