"use client";

/** زیربخش «مدیریت رضایت» — لیست انسداد سراسری + دفتر رضایت. */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/site/misc";
import { ShieldCheck, ShieldBan, Trash2, ChevronRight, ChevronLeft } from "lucide-react";

type SuppressionRow = { id: string; phoneE164: string; leadId: string | null; reason: string; channel: string; source: string; createdAt: string };
type ConsentsResponse = { items: SuppressionRow[]; total: number; page: number; pageSize: number };

const REASON_LABELS: Record<string, string> = {
  UNSUBSCRIBED: "لغو اشتراک", BLOCKED: "مسدود توسط مدیر", BOUNCE: "برگشت پیام", ADMIN: "مدیر",
};

export function ConsentSection() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [removeId, setRemoveId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["marketing-suppressions", page],
    queryFn: () => api.get<ConsentsResponse>(`/api/admin/marketing?view=suppressions&page=${page}`),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.post("/api/admin/marketing", { action: "suppression.remove", id }),
    onSuccess: () => { toast.success("انسداد با احراز رضایت معتبر حذف شد"); setRemoveId(null); qc.invalidateQueries({ queryKey: ["marketing-suppressions"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const mask = (e164: string) => {
    const local = "0" + e164.replace("+98", "");
    return `${local.slice(0, 4)}*****${local.slice(-3)}`;
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4">
        <h3 className="text-sm font-bold">لیست انسداد سراسری (Suppression)</h3>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          هر شماره در این لیست در دو لایه کنترل می‌شود: هنگام تعیین گیرندگان کمپین و مجدداً بلافاصله قبل از هر ارسال. حذف انسداد فقط توسط مدیر ارشد و فقط برای شماره‌ای که رضایت معتبر ثبت‌شده دارد ممکن است.
        </p>

        {isLoading ? (
          <div className="mt-3 space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !data || data.items.length === 0 ? (
          <EmptyState icon={<ShieldCheck className="h-6 w-6" />} title="انسدادی ثبت نشده" desc="لیست انسداد خالی است" />
        ) : (
          <>
            <div className="mt-3 overflow-x-auto rounded-xl border">
              <table className="w-full text-xs">
                <thead><tr className="border-b bg-muted/40 text-muted-foreground">
                  <th className="p-2.5 text-right">شماره (ماسک)</th><th className="p-2.5 text-right">دلیل</th>
                  <th className="p-2.5 text-right">منبع</th><th className="p-2.5 text-right">زمان</th><th className="p-2.5"></th>
                </tr></thead>
                <tbody>
                  {data.items.map((s) => (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="p-2.5 font-bold tabular-nums" dir="ltr">{mask(s.phoneE164)}</td>
                      <td className="p-2.5"><Badge variant="outline" className="text-rose-600">{REASON_LABELS[s.reason] ?? s.reason}</Badge></td>
                      <td className="p-2.5 text-muted-foreground">{s.source}</td>
                      <td className="p-2.5 text-muted-foreground">{faDateTime(s.createdAt.slice(0, 16).replace("T", " "))}</td>
                      <td className="p-2.5">
                        <Button aria-label="حذف" size="sm" variant="ghost" className="text-rose-600" onClick={() => setRemoveId(s.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>مجموع: {faNum(data.total)}</span>
              <div className="flex gap-1.5">
                <Button aria-label="صفحه قبل" size="sm" variant="outline" disabled={data.page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronRight className="h-4 w-4" /></Button>
                <Button aria-label="صفحه بعد" size="sm" variant="outline" disabled={data.page * data.pageSize >= data.total} onClick={() => setPage((p) => p + 1)}><ChevronLeft className="h-4 w-4" /></Button>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs leading-6 dark:border-emerald-900 dark:bg-emerald-950/20">
        <div className="mb-1 flex items-center gap-1.5 font-bold"><ShieldCheck className="h-4 w-4 text-emerald-600" /> اصول رضایت (هرگز نقض نمی‌شود)</div>
        <ul className="list-inside list-disc space-y-1 text-muted-foreground">
          <li>شماره تلفن عمومی در آگهی، رضایت تبلیغاتی نیست.</li>
          <li>هر رضایت با منبع، نسخه متن، زمان و مدرک ثبت می‌شود و دفتر آن ضمیمه‌ای (append-only) است.</li>
          <li>لغو اشتراک فوری است و پس از آن هیچ پیام بازاریابی دیگری ارسال نمی‌شود.</li>
        </ul>
      </div>

      <Dialog open={!!removeId} onOpenChange={(o) => !o && setRemoveId(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5"><ShieldBan className="h-4 w-4 text-rose-600" /> حذف انسداد</DialogTitle>
            <DialogDescription>این عملیات فقط برای مدیر ارشد و فقط با رضایت معتبر ثبت‌شده مجاز است و در لاگ ممیزی ثبت می‌شود.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveId(null)}>انصراف</Button>
            <Button variant="destructive" onClick={() => removeId && remove.mutate(removeId)} disabled={remove.isPending}>حذف انسداد</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
