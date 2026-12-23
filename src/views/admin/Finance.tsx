"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCcw, Wallet, Receipt, CheckCircle2, RotateCcw, Ban, Unlock, FlaskConical, Globe2 } from "lucide-react";
import { api } from "@/lib/api";
import { faDateTime, money, faNum } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

type GatewayStatus = { mode: "sandbox" | "production"; enabled: boolean; sandboxAllowed: boolean; sandboxConfigured: boolean; productionConfigured: boolean };

type FinanceData = {
  summary: {
    walletsCount: number; walletLiability: number; successfulPaymentCount: number;
    successfulPaymentVolume: number; walletCredits: number; walletDebits: number;
    pendingPayments: number; failedPayments: number; ledgerEntries: number;
  };
  wallets: Array<{ id: string; userId: string; user: { id: string; fullName: string | null; phone: string }; balance: number; status: string }>;
  payments: Array<{
    id: string; userId: string; amount: number; purpose: string; status: string; gateway: string;
    authority: string | null; refId: string | null; refundedAmount: number; createdAt: string;
    user: { id: string; fullName: string | null; phone: string };
    booking: { id: string; code: string } | null;
  }>;
  accountingNote: string;
};

export function FinanceSection() {
  const [search, setSearch] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"CREDIT" | "DEBIT">("CREDIT");
  const [reason, setReason] = useState("");
  const [refundPayment, setRefundPayment] = useState<FinanceData["payments"][number] | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const queryClient = useQueryClient();
  const gatewayQuery = useQuery({ queryKey: ["admin-payment-gateway"], queryFn: () => api.get<GatewayStatus>("/api/admin/payment-gateway"), retry: 1 });
  const query = useQuery({
    queryKey: ["admin-finance", search],
    queryFn: () => api.get<FinanceData>(`/api/admin/finance?q=${encodeURIComponent(search)}`),
    retry: 1,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin-finance"] });
  const adjust = useMutation({
    mutationFn: () => api.post("/api/admin/finance", {
      action: "adjust", userId: targetUserId, amount: Number(amount), direction, reason,
      idempotencyKey: crypto.randomUUID(),
    }),
    onSuccess: () => { toast.success("اصلاح موجودی ثبت شد"); setAmount(""); setReason(""); refresh(); },
    onError: (error) => toast.error((error as Error).message),
  });
  const refund = useMutation({
    mutationFn: () => refundPayment ? api.post("/api/admin/finance", {
      action: "refund-to-wallet", paymentId: refundPayment.id, amount: Number(refundAmount),
      reason: refundReason, idempotencyKey: crypto.randomUUID(),
    }) : Promise.reject(new Error("تراکنش انتخاب نشده است")),
    onSuccess: () => { toast.success("مبلغ به کیف پول کاربر بازگردانده شد"); setRefundPayment(null); setRefundAmount(""); setRefundReason(""); refresh(); },
    onError: (error) => toast.error((error as Error).message),
  });
  const walletStatus = useMutation({
    mutationFn: (input: { walletId: string; status: "ACTIVE" | "SUSPENDED"; reason: string }) => api.post("/api/admin/finance", { action: "wallet-status", ...input }),
    onSuccess: () => { toast.success("وضعیت کیف پول تغییر کرد"); refresh(); },
    onError: (error) => toast.error((error as Error).message),
  });
  const reconcile = useMutation({
    mutationFn: () => api.post<{ recoveredTopups: number; mismatches: Array<{ userId: string; storedBalance: number; ledgerBalance: number }> }>("/api/admin/finance", { action: "reconcile" }),
    onSuccess: (result) => {
      toast.success(`تطبیق انجام شد؛ ${faNum(result.recoveredTopups)} شارژ بازیابی شد و ${faNum(result.mismatches.length)} مغایرت یافت شد.`);
      refresh();
    },
    onError: (error) => toast.error((error as Error).message),
  });
  const data = query.data;

  return (
    <section className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black">مدیریت مالی و کیف پول</h2>
          <p className="mt-1 text-xs text-muted-foreground">مدیریت تراکنش‌ها، موجودی کاربران، بازپرداخت و تطبیق حساب‌ها</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={reconcile.isPending} onClick={() => reconcile.mutate()}>
            <CheckCircle2 className="h-4 w-4" /> {reconcile.isPending ? "در حال تطبیق..." : "تطبیق مالی"}
          </Button>
          <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <RefreshCcw className={query.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} /> به‌روزرسانی
          </Button>
        </div>
      </div>

      {gatewayQuery.data && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-xs">
        <span className="font-bold">محیط فعال درگاه زرین‌پال</span>
        <span className={gatewayQuery.data.mode === "sandbox" ? "inline-flex items-center gap-2 rounded-full bg-amber-500/10 px-3 py-1.5 font-bold text-amber-700" : "inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1.5 font-bold text-emerald-700"}>
          {gatewayQuery.data.mode === "sandbox" ? <FlaskConical className="h-3.5 w-3.5" /> : <Globe2 className="h-3.5 w-3.5" />}
          {gatewayQuery.data.mode === "sandbox" ? "Sandbox · آزمایشی" : "Production · واقعی"}
          · {gatewayQuery.data.enabled ? "فعال" : "غیرفعال"}
        </span>
      </div>}

      {query.isLoading ? <div className="h-40 animate-pulse rounded-2xl border bg-muted/40" /> :
       query.isError ? <div className="rounded-xl border border-destructive/30 p-4 text-sm">دریافت گزارش مالی ناموفق بود.</div> : data && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric title="کل موجودی کیف پول کاربران" value={money(data.summary.walletLiability) + " تومان"} icon={<Wallet className="h-4 w-4" />} />
          <Metric title="حجم پرداخت‌های موفق" value={money(data.summary.successfulPaymentVolume) + " تومان"} icon={<Receipt className="h-4 w-4" />} />
          <Metric title="پرداخت‌های در انتظار" value={faNum(data.summary.pendingPayments)} icon={<AlertTriangle className="h-4 w-4" />} />
          <Metric title="تعداد دفترکل" value={faNum(data.summary.ledgerEntries)} icon={<RotateCcw className="h-4 w-4" />} />
        </div>

        <div className="rounded-2xl border border-amber-300/50 bg-amber-50 p-4 text-xs leading-6 text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
          <b>نکته حسابداری:</b> {data.accountingNote}
        </div>

        <div className="rounded-2xl border bg-card p-5">
          <h3 className="mb-3 text-sm font-black">اصلاح موجودی کیف پول</h3>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={targetUserId} onChange={e => setTargetUserId(e.target.value)}>
              <option value="">انتخاب کاربر</option>
              {data.wallets.map(w => <option key={w.userId} value={w.userId}>{w.user.fullName || w.user.phone} — {money(w.balance)} تومان</option>)}
            </select>
            <Input type="number" min="1" value={amount} onChange={e => setAmount(e.target.value)} placeholder="مبلغ به تومان" />
            <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={direction} onChange={e => setDirection(e.target.value as "CREDIT" | "DEBIT")}>
              <option value="CREDIT">افزایش موجودی</option><option value="DEBIT">کاهش موجودی</option>
            </select>
            <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="دلیل اجباری اصلاح موجودی" maxLength={500} />
          </div>
          <Button className="mt-3" size="sm" disabled={!targetUserId || !Number.isSafeInteger(Number(amount)) || Number(amount) <= 0 || reason.trim().length < 5 || adjust.isPending} onClick={() => adjust.mutate()}>
            {adjust.isPending ? "در حال ثبت..." : "ثبت سند اصلاح موجودی"}
          </Button>
        </div>

        <div className="rounded-2xl border bg-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-black">کیف پول کاربران</h3>
            <Input className="max-w-xs" value={search} onChange={e => setSearch(e.target.value)} placeholder="جستجو بر اساس نام یا موبایل..." />
          </div>
          <div className="space-y-2">
            {data.wallets.map(w => (
              <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
                <div><div className="text-xs font-bold">{w.user.fullName || "کاربر بدون نام"}</div><div className="mt-1 text-[11px] text-muted-foreground" dir="ltr">{w.user.phone}</div></div>
                <div className="flex items-center gap-2">
                  <div className="text-left"><div className="text-sm font-black">{money(w.balance)} تومان</div><div className="text-[10px] text-muted-foreground">{w.status === "ACTIVE" ? "فعال" : w.status}</div></div>
                  <Button size="sm" variant="outline" disabled={walletStatus.isPending} onClick={() => {
                    const next = w.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                    const why = window.prompt(next === "SUSPENDED" ? "دلیل تعلیق کیف پول را وارد کنید:" : "دلیل فعال‌سازی مجدد کیف پول را وارد کنید:");
                    if (why && why.trim().length >= 5) walletStatus.mutate({ walletId: w.id, status: next, reason: why.trim() });
                  }}>
                    {w.status === "ACTIVE" ? <><Ban className="h-3.5 w-3.5" /> تعلیق</> : <><Unlock className="h-3.5 w-3.5" /> فعال‌سازی</>}
                  </Button>
                </div>
              </div>
            ))}
            {!data.wallets.length && <p className="py-5 text-center text-xs text-muted-foreground">کیف پولی با این جستجو پیدا نشد.</p>}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-5">
          <h3 className="mb-3 text-sm font-black">تراکنش‌های درگاه و پرداخت رزرو</h3>
          <div className="space-y-2">
            {data.payments.map(p => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold">{p.user.fullName || p.user.phone} · {p.purpose === "WALLET_TOPUP" ? "شارژ کیف پول" : "پرداخت رزرو"}</div>
                  <div className="mt-1 break-all text-[10px] text-muted-foreground">{p.authority || p.id} {p.booking?.code ? "· " + p.booking.code : ""}</div>
                  <div className="mt-1 text-[10px] text-muted-foreground">{faDateTime(p.createdAt)} · {p.gateway === "ZARINPAL_SANDBOX" ? "زرین‌پال آزمایشی · بدون اثر مالی" : p.gateway}</div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-left"><div className="text-sm font-black">{money(p.amount)} تومان</div><div className="text-[10px] text-muted-foreground">{p.status === "SANDBOX_SUCCESS" ? "موفق آزمایشی · بدون ثبت مالی" : p.status}</div></div>
                  {p.purpose === "BOOKING" && ["SUCCESS", "PARTIALLY_REFUNDED"].includes(p.status) && p.refundedAmount < p.amount && (
                    <Button size="sm" variant="outline" onClick={() => { setRefundPayment(p); setRefundAmount(String(p.amount - p.refundedAmount)); }}>
                      بازپرداخت به کیف پول
                    </Button>
                  )}
                </div>
              </div>
            ))}
            {!data.payments.length && <p className="py-5 text-center text-xs text-muted-foreground">تراکنشی ثبت نشده است.</p>}
          </div>
        </div>
       </>}

      {refundPayment && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="بازپرداخت به کیف پول">
          <div className="w-full max-w-md space-y-3 rounded-2xl border bg-card p-5 shadow-xl">
            <h3 className="font-black">بازپرداخت به کیف پول کاربر</h3>
            <p className="text-xs text-muted-foreground">تراکنش {refundPayment.id} — حداکثر مبلغ قابل بازپرداخت: {money(refundPayment.amount - refundPayment.refundedAmount)} تومان</p>
            <Input type="number" min="1" max={refundPayment.amount - refundPayment.refundedAmount} value={refundAmount} onChange={e => setRefundAmount(e.target.value)} placeholder="مبلغ بازپرداخت" />
            <Input value={refundReason} onChange={e => setRefundReason(e.target.value)} placeholder="دلیل بازپرداخت (اجباری)" maxLength={500} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRefundPayment(null)}>انصراف</Button>
              <Button type="button" disabled={!Number.isSafeInteger(Number(refundAmount)) || Number(refundAmount) <= 0 || Number(refundAmount) > refundPayment.amount - refundPayment.refundedAmount || refundReason.trim().length < 5 || refund.isPending} onClick={() => refund.mutate()}>
                {refund.isPending ? "در حال ثبت..." : "ثبت بازپرداخت"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Metric({ title, value, icon }: { title: string; value: string; icon: React.ReactNode }) {
  return <div className="rounded-2xl border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground">{icon}{title}</div><div className="mt-3 text-lg font-black">{value}</div></div>;
}
