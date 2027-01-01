"use client";

import { SkeletonList } from "@/components/loading/skeletons";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCcw, Wallet, Receipt, CheckCircle2, RotateCcw, Ban, Unlock, FlaskConical, Globe2 } from "lucide-react";
import { api } from "@/lib/api";
import { faDateTime, money, faNum } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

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

type WalletStatusTarget = { walletId: string; userName: string; userPhone: string; currentStatus: string; next: "ACTIVE" | "SUSPENDED" };

export function FinanceSection() {
  const [search, setSearch] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"CREDIT" | "DEBIT">("CREDIT");
  const [reason, setReason] = useState("");
  const [confirmAdjust, setConfirmAdjust] = useState(false);
  const [refundPayment, setRefundPayment] = useState<FinanceData["payments"][number] | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [walletStatusTarget, setWalletStatusTarget] = useState<WalletStatusTarget | null>(null);
  const [walletStatusReason, setWalletStatusReason] = useState("");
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
    onSuccess: () => { toast.success("اصلاح موجودی ثبت شد"); setAmount(""); setReason(""); setConfirmAdjust(false); refresh(); },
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
    onSuccess: () => { toast.success("وضعیت کیف پول تغییر کرد"); setWalletStatusTarget(null); setWalletStatusReason(""); refresh(); },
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

  // داده واقعی موجودی کاربر انتخاب‌شده — بدون محاسبه فرضی
  const selectedWallet = data?.wallets.find((w) => w.userId === targetUserId);
  const adjustValid = Boolean(
    targetUserId && Number.isSafeInteger(Number(amount)) && Number(amount) > 0 && reason.trim().length >= 5,
  );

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

      {/* E: چهار وضعیت مستقل — خطا با دکمه تلاش مجدد، هرگز به «خالی» تبدیل نمی‌شود */}
      {query.isLoading ? <SkeletonList itemClassName="h-40 rounded-2xl" /> :
       query.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" role="alert">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">دریافت گزارش مالی ناموفق بود</p>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">
                {query.error instanceof Error ? query.error.message : "خطای نامشخص"} — گزارش مالی داده حساسی است؛ بدون دریافت موفق، هیچ عددی نمایش داده نمی‌شود.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
              <RefreshCcw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} /> تلاش مجدد
            </Button>
          </div>
        </div>
      ) : data && <>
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
            <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={targetUserId} onChange={e => setTargetUserId(e.target.value)} aria-label="انتخاب کاربر">
              <option value="">انتخاب کاربر</option>
              {data.wallets.map(w => <option key={w.userId} value={w.userId}>{w.user.fullName || w.user.phone} — {money(w.balance)} تومان</option>)}
            </select>
            <Input type="number" min="1" value={amount} onChange={e => setAmount(e.target.value)} placeholder="مبلغ به تومان" aria-label="مبلغ اصلاح موجودی به تومان" />
            <select className="h-10 rounded-lg border bg-background px-3 text-sm" value={direction} onChange={e => setDirection(e.target.value as "CREDIT" | "DEBIT")} aria-label="نوع عملیات">
              <option value="CREDIT">افزایش موجودی</option><option value="DEBIT">کاهش موجودی</option>
            </select>
            <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="دلیل اجباری اصلاح موجودی" maxLength={500} aria-label="دلیل اصلاح موجودی" />
          </div>
          <Button className="mt-3" size="sm" disabled={!adjustValid || adjust.isPending} onClick={() => setConfirmAdjust(true)}>
            {adjust.isPending ? "در حال ثبت..." : "بررسی و ثبت سند اصلاح موجودی"}
          </Button>
          {amount && !Number.isSafeInteger(Number(amount)) && <p className="mt-2 text-xs text-destructive">مبلغ باید عدد صحیح باشد.</p>}
        </div>

        <div className="rounded-2xl border bg-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-black">کیف پول کاربران</h3>
            <Input className="max-w-xs" value={search} onChange={e => setSearch(e.target.value)} placeholder="جستجو بر اساس نام یا موبایل..." aria-label="جستجوی کیف پول کاربران" />
          </div>
          <div className="space-y-2">
            {data.wallets.map(w => (
              <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
                <div><div className="text-xs font-bold">{w.user.fullName || "کاربر بدون نام"}</div><div className="mt-1 text-[11px] text-muted-foreground" dir="ltr">{w.user.phone}</div></div>
                <div className="flex items-center gap-2">
                  <div className="text-left"><div className="text-sm font-black">{money(w.balance)} تومان</div><div className="text-[10px] text-muted-foreground">{w.status === "ACTIVE" ? "فعال" : w.status}</div></div>
                  <Button size="sm" variant="outline" disabled={walletStatus.isPending} onClick={() => {
                    const next = w.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                    setWalletStatusTarget({ walletId: w.id, userName: w.user.fullName || "کاربر بدون نام", userPhone: w.user.phone, currentStatus: w.status, next });
                    setWalletStatusReason("");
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
                    <Button size="sm" variant="outline" onClick={() => { setRefundPayment(p); setRefundAmount(String(p.amount - p.refundedAmount)); setRefundReason(""); }}>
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

      {/* E3: مرحله تأیید اصلاح موجودی — نمایش اطلاعات واقعی و ارسال یک‌باره درخواست */}
      <Dialog open={confirmAdjust} onOpenChange={(v) => !v && setConfirmAdjust(false)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>تأیید اصلاح موجودی کیف پول</DialogTitle>
            <DialogDescription>پیش از ثبت سند نهایی، اطلاعات را بررسی کنید. این عملیات در دفترکل ثبت می‌شود.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-xl border bg-muted/40 p-3 text-xs leading-6">
            <div className="flex justify-between"><span className="text-muted-foreground">کاربر</span><span className="font-bold">{selectedWallet ? `${selectedWallet.user.fullName || "کاربر بدون نام"} — ${faNum(selectedWallet.user.phone)}` : "—"}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">موجودی فعلی</span><span className="font-bold tabular-nums">{selectedWallet ? `${money(selectedWallet.balance)} تومان` : "—"}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">نوع عملیات</span><span className={cn("font-bold", direction === "CREDIT" ? "text-emerald-600" : "text-destructive")}>{direction === "CREDIT" ? "افزایش موجودی" : "کاهش موجودی"}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">مبلغ</span><span className="font-black tabular-nums">{money(Number(amount) || 0)} تومان</span></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground shrink-0">دلیل</span><span className="font-bold text-left">{reason.trim() || "—"}</span></div>
          </div>
          {adjust.isError && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive" role="alert">
              ثبت ناموفق بود: {adjust.error instanceof Error ? adjust.error.message : "خطای نامشخص"}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAdjust(false)}>بازگشت</Button>
            <Button disabled={adjust.isPending || !adjustValid} onClick={() => adjust.mutate()}>
              {adjust.isPending ? "در حال ثبت..." : "تأیید نهایی و ثبت"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* E2: بازپرداخت با Dialog استاندارد — Escape/Focus Trap/بازگردانی Focus بر عهده Radix */}
      <Dialog open={!!refundPayment} onOpenChange={(v) => { if (!v) { setRefundPayment(null); } }}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>بازپرداخت به کیف پول کاربر</DialogTitle>
            <DialogDescription>
              تراکنش {refundPayment?.id} — حداکثر مبلغ قابل بازپرداخت: {refundPayment ? money(refundPayment.amount - refundPayment.refundedAmount) : "—"} تومان
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="refund-amount">مبلغ بازپرداخت (تومان)</Label>
              <Input id="refund-amount" type="number" min="1" max={refundPayment ? refundPayment.amount - refundPayment.refundedAmount : undefined} value={refundAmount} onChange={e => setRefundAmount(e.target.value)} aria-label="مبلغ بازپرداخت" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refund-reason">دلیل بازپرداخت (اجباری)</Label>
              <Input id="refund-reason" value={refundReason} onChange={e => setRefundReason(e.target.value)} maxLength={500} aria-label="دلیل بازپرداخت" />
              {refundReason.trim().length > 0 && refundReason.trim().length < 5 && <p className="text-[10px] text-destructive">دلیل باید حداقل ۵ نویسه باشد.</p>}
            </div>
          </div>
          {refund.isError && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive" role="alert">
              ثبت ناموفق بود: {refund.error instanceof Error ? refund.error.message : "خطای نامشخص"}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefundPayment(null)}>انصراف</Button>
            <Button
              disabled={!Number.isSafeInteger(Number(refundAmount)) || Number(refundAmount) <= 0 || (refundPayment ? Number(refundAmount) > refundPayment.amount - refundPayment.refundedAmount : true) || refundReason.trim().length < 5 || refund.isPending}
              onClick={() => refund.mutate()}
            >
              {refund.isPending ? "در حال ثبت..." : "ثبت بازپرداخت"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* E1: تغییر وضعیت کیف پول با Dialog استاندارد — جایگزین window.prompt */}
      <Dialog open={!!walletStatusTarget} onOpenChange={(v) => { if (!v) { setWalletStatusTarget(null); setWalletStatusReason(""); } }}>
        <DialogContent dir="rtl" className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {walletStatusTarget?.next === "SUSPENDED" ? <Ban className="h-4 w-4 text-destructive" /> : <Unlock className="h-4 w-4 text-emerald-600" />}
              {walletStatusTarget?.next === "SUSPENDED" ? "تعلیق کیف پول کاربر" : "فعال‌سازی مجدد کیف پول"}
            </DialogTitle>
            <DialogDescription>
              {walletStatusTarget ? `${walletStatusTarget.userName} — ${faNum(walletStatusTarget.userPhone)} · وضعیت فعلی: ${walletStatusTarget.currentStatus === "ACTIVE" ? "فعال" : "معلق"}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="wallet-status-reason">دلیل این عملیات (اجباری)</Label>
              <Input id="wallet-status-reason" value={walletStatusReason} onChange={e => setWalletStatusReason(e.target.value)} maxLength={500} placeholder="حداقل ۵ نویسه — در دفترکل ثبت می‌شود" aria-label="دلیل تغییر وضعیت کیف پول" />
              {walletStatusReason.trim().length > 0 && walletStatusReason.trim().length < 5 && <p className="text-[10px] text-destructive">دلیل باید حداقل ۵ نویسه باشد.</p>}
              {walletStatusTarget?.next === "SUSPENDED" && <p className="text-[10px] text-muted-foreground">کیف پول معلق، شارژ و پرداخت جدید نمی‌پذیرد.</p>}
            </div>
            {walletStatus.isError && (
              <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive" role="alert">
                ثبت ناموفق بود: {walletStatus.error instanceof Error ? walletStatus.error.message : "خطای نامشخص"}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setWalletStatusTarget(null); setWalletStatusReason(""); }}>انصراف</Button>
            <Button
              variant={walletStatusTarget?.next === "SUSPENDED" ? "destructive" : "default"}
              disabled={walletStatus.isPending || walletStatusReason.trim().length < 5}
              onClick={() => walletStatusTarget && walletStatus.mutate({ walletId: walletStatusTarget.walletId, status: walletStatusTarget.next, reason: walletStatusReason.trim() })}
            >
              {walletStatus.isPending ? "در حال ثبت..." : walletStatusTarget?.next === "SUSPENDED" ? "تأیید تعلیق" : "تأیید فعال‌سازی"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Metric({ title, value, icon }: { title: string; value: string; icon: React.ReactNode }) {
  return <div className="rounded-2xl border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground">{icon}{title}</div><div className="mt-3 text-lg font-black">{value}</div></div>;
}
