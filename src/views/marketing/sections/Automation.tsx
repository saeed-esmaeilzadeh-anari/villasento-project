"use client";

/** زیربخش «تنظیمات اتوماسیون» — سهمیه ارسال، ساعات سکوت تهران، کلیدهای ایمنی. */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/site/misc";
import { Activity, Save, Zap, MoonStar } from "lucide-react";
import type { AutomationSettings } from "../types";
import { SkeletonList } from "@/components/loading/skeletons";
import { ErrorState } from "@/components/site/misc";

export function AutomationSection({ isSuper }: { isSuper: boolean }) {
  const qc = useQueryClient();
  const [confirmRealSend, setConfirmRealSend] = useState(false);

  const { data, isError, refetch } = useQuery({
    queryKey: ["marketing-automation"],
    queryFn: () => api.get<AutomationSettings>("/api/admin/marketing?view=automation"),
  });

  const [draft, setDraft] = useState<Partial<AutomationSettings>>({});
  const value = (k: keyof AutomationSettings, fallback: string | number | boolean) =>
    draft[k] !== undefined ? draft[k] : (data?.[k] ?? fallback);

  const save = useMutation({
    mutationFn: (values: Record<string, string>) => api.post("/api/admin/marketing", { action: "settings.update", values }),
    onSuccess: () => { toast.success("تنظیمات ذخیره شد"); qc.invalidateQueries({ queryKey: ["marketing-automation"] }); qc.invalidateQueries({ queryKey: ["marketing-overview"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const tick = useMutation({
    mutationFn: () => api.post<{ processed: number; sent: number; failed: number; skipped: number; reason?: string }>("/api/admin/marketing", { action: "queue.tick" }),
    onSuccess: (r) => {
      toast.success(`اجرای دستی صف: پردازش ${r.processed} — ارسال ${r.sent}، ناموفق ${r.failed}، مستثنا ${r.skipped}${r.reason ? ` (${r.reason})` : ""}`);
      qc.invalidateQueries({ queryKey: ["marketing-campaigns"] });
      qc.invalidateQueries({ queryKey: ["marketing-overview"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!data) return isError
    ? <ErrorState title="دریافت تنظیمات اتوماسیون ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList count={3} className="space-y-3" itemClassName="h-20" />;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4">
        <h3 className="mb-3 flex items-center gap-1.5 text-sm font-bold"><Activity className="h-4 w-4" /> پارامترهای اتوماسیون ارسال</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border p-3">
            <Label className="text-xs">سقف ارسال روزانه برای هر سرنخ</Label>
            <Input className="mt-1.5 w-28" type="number" min={1} max={10} value={String(value("frequencyCapPerDay", 1))} onChange={(e) => setDraft((d) => ({ ...d, frequencyCapPerDay: Number(e.target.value) }))} />
            <p className="mt-1 text-[10px] text-muted-foreground">۱ = هر سرنخ حداکثر یک پیام در روز (پیشنهادی)</p>
          </div>
          <div className="rounded-xl border p-3">
            <Label className="text-xs">نرخ ارسال در دقیقه (هر کمپین)</Label>
            <Input className="mt-1.5 w-28" type="number" min={1} max={120} value={String(value("ratePerMinute", 20))} onChange={(e) => setDraft((d) => ({ ...d, ratePerMinute: Number(e.target.value) }))} />
            <p className="mt-1 text-[10px] text-muted-foreground">برای جلوگیری از مسدودی ارائه‌دهنده</p>
          </div>
          <div className="rounded-xl border p-3">
            <Label className="text-xs">حداکثر تلاش مجدد</Label>
            <Input className="mt-1.5 w-28" type="number" min={1} max={5} value={String(value("maxAttempts", 3))} onChange={(e) => setDraft((d) => ({ ...d, maxAttempts: Number(e.target.value) }))} />
            <p className="mt-1 text-[10px] text-muted-foreground">بک‌آف نمایی: ۱ → ۲ → ۴ دقیقه…</p>
          </div>
          <div className="rounded-xl border p-3">
            <Label className="text-xs flex items-center gap-1"><MoonStar className="h-3.5 w-3.5" /> شروع ساعات سکوت (ساعت تهران)</Label>
            <Input className="mt-1.5 w-28" type="number" min={0} max={23} value={String(value("quietStartHour", 9))} onChange={(e) => setDraft((d) => ({ ...d, quietStartHour: Number(e.target.value) }))} />
          </div>
          <div className="rounded-xl border p-3">
            <Label className="text-xs">پایان ساعات سکوت (ساعت تهران)</Label>
            <Input className="mt-1.5 w-28" type="number" min={0} max={23} value={String(value("quietEndHour", 21))} onChange={(e) => setDraft((d) => ({ ...d, quietEndHour: Number(e.target.value) }))} />
            <p className="mt-1 text-[10px] text-muted-foreground">بین ساعات سکوت هیچ پیامی ارسال نمی‌شود.</p>
          </div>
          <div className="rounded-xl border p-3">
            <Label className="text-xs">پردازنده صف</Label>
            <div className="mt-2 flex items-center gap-2">
              <Switch checked={value("queueEnabled", true) as boolean} onCheckedChange={(v) => setDraft((d) => ({ ...d, queueEnabled: v }))} />
              <span className="text-xs text-muted-foreground">{value("queueEnabled", true) ? "فعال" : "خاموش"}</span>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => save.mutate({
            frequencyCapPerDay: String(value("frequencyCapPerDay", 1)),
            ratePerMinute: String(value("ratePerMinute", 20)),
            maxAttempts: String(value("maxAttempts", 3)),
            quietStartHour: String(value("quietStartHour", 9)),
            quietEndHour: String(value("quietEndHour", 21)),
            queueEnabled: String(value("queueEnabled", true)),
          })} disabled={save.isPending}><Save className="h-4 w-4" /> ذخیره تنظیمات</Button>
          <Button size="sm" variant="outline" onClick={() => tick.mutate()} disabled={tick.isPending || !isSuper}><Zap className="h-4 w-4" /> اجرای دستی صف (مدیر ارشد)</Button>
        </div>
      </div>

      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30">
        <h3 className="text-sm font-bold text-amber-700 dark:text-amber-300">کلید ارسال واقعی (Real Send)</h3>
        <p className="mt-1 text-xs leading-6 text-muted-foreground">
          تا وقتی این کلید خاموش است، همه ارسال‌ها شبیه‌سازی DEMO هستند و پیام واقعی به هیچ ارائه‌دهنده‌ای نمی‌رود.
          روشن کردن آن فقط توسط «مدیر ارشد» و پس از تأیید صریح ممکن است؛ هر کمپین واقعی به‌تنهایی هم نیاز به تأیید صریح مدیر ارشد دارد.
        </p>
        <div className="mt-3 flex items-center gap-3">
          <Switch
            checked={value("realSendEnabled", false) as boolean}
            disabled={!isSuper}
            onCheckedChange={(v) => {
              // Turning the gate OFF is always safe and immediate; turning it
              // ON requires the explicit confirmation dialog below.
              if (v) setConfirmRealSend(true);
              else save.mutate({ realSendEnabled: "false" });
            }}
          />
          <span className="text-xs font-bold">{value("realSendEnabled", false) ? "روشن — ارسال واقعی مجاز" : "خاموش — فقط DEMO"}</span>
        </div>
        {!isSuper && <p className="mt-2 text-[11px] text-rose-600">تغییر این کلید فقط با حساب «مدیر ارشد» ممکن است.</p>}
      </div>

      <Dialog open={confirmRealSend} onOpenChange={setConfirmRealSend}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>تأیید ارسال واقعی پیام‌های بازاریابی</DialogTitle>
            <DialogDescription>
              با روشن کردن این کلید، پیام‌های کمپین‌های «تأییدشده» واقعاً از طریق ارائه‌دهندگان پیکربندی‌شده ارسال می‌شوند.
              مطمئن شوید قالب پیام، لیست انسداد و رضایت‌ها بررسی شده‌اند.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRealSend(false)}>انصراف</Button>
            <Button variant="destructive" onClick={() => { save.mutate({ realSendEnabled: "true" }); setConfirmRealSend(false); }}>روشن کردن کلید ارسال واقعی</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
