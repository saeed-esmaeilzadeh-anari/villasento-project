"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, RefreshCcw, Wallet, CreditCard } from "lucide-react";
import { api } from "@/lib/api";
import { faDateTime, faNum, money } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { JalaliDateRange } from "@/components/site/JalaliDatePicker";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

type WalletData = {
  wallet: { id: string; balance: number; currency: string; status: string; updatedAt: string };
  summary: { totalCredits: number; totalDebits: number };
  transactions: Array<{
    id: string; type: string; creditAmount: number; debitAmount: number;
    balanceBefore: number; balanceAfter: number; status: string; description: string;
    createdAt: string; bookingId: string | null;
  }>;
  limits: { minimum: number; maximum: number; suggested: number[] };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

const TYPE_LABELS: Record<string, string> = {
  DEPOSIT: "شارژ کیف پول", WITHDRAWAL: "برداشت", PURCHASE: "خرید",
  RESERVATION_PAYMENT: "پرداخت رزرو", REFUND: "بازپرداخت",
  ADMIN_CREDIT: "افزایش توسط مدیر", ADMIN_DEBIT: "کاهش توسط مدیر",
  REVERSAL: "برگشت تراکنش", ADJUSTMENT: "اصلاح موجودی",
};

export function WalletTab() {
  const [amount, setAmount] = useState("500000");
  const [page, setPage] = useState(1);
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const queryClient = useQueryClient();
  const walletParams = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (type) walletParams.set("type", type);
  if (status) walletParams.set("status", status);
  if (from) walletParams.set("from", from);
  if (to) walletParams.set("to", to);
  const walletQuery = useQuery({
    queryKey: ["wallet", page, type, status, from, to],
    queryFn: () => api.get<WalletData>(`/api/wallet?${walletParams.toString()}`),
    retry: 1,
  });
  const topup = useMutation({
    mutationFn: () => api.post<{ redirectUrl: string | null }>("/api/wallet", {
      action: "topup",
      amount: Number(amount),
      idempotencyKey: crypto.randomUUID(),
    }),
    onSuccess: (result) => {
      if (result.redirectUrl) window.location.assign(result.redirectUrl);
      else {
        toast.success("این درخواست قبلاً ثبت شده است");
        void queryClient.invalidateQueries({ queryKey: ["wallet"] });
      }
    },
    onError: (error) => toast.error((error as Error).message || "شروع پرداخت ناموفق بود"),
  });

  const data = walletQuery.data;
  const amountValue = Number(amount);
  const validAmount = Number.isSafeInteger(amountValue) && amountValue > 0 &&
    !!data && amountValue >= data.limits.minimum && amountValue <= data.limits.maximum;

  return (
    <section className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black">کیف پول ویلاسنتو</h2>
          <p className="mt-1 text-xs text-muted-foreground">موجودی و گردش مالی حساب کاربری شما</p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={walletQuery.isFetching} onClick={() => void walletQuery.refetch()}>
          <RefreshCcw className={walletQuery.isFetching ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} /> به‌روزرسانی
        </Button>
      </div>

      {walletQuery.isLoading ? (
        <div className="h-36 animate-pulse rounded-3xl border bg-muted/40" />
      ) : walletQuery.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm" role="alert">
          دریافت اطلاعات کیف پول ناموفق بود.
          <Button className="mt-3" variant="outline" size="sm" onClick={() => void walletQuery.refetch()}>تلاش مجدد</Button>
        </div>
      ) : data && (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-3xl bg-primary p-5 text-primary-foreground md:col-span-1">
              <div className="flex items-center gap-2 text-xs opacity-90"><Wallet className="h-4 w-4" /> موجودی قابل استفاده</div>
              <div className="mt-4 text-2xl font-black tabular-nums">{money(data.wallet.balance)} <span className="text-sm font-semibold">تومان</span></div>
              <div className="mt-3 text-[11px] opacity-80">وضعیت کیف پول: {data.wallet.status === "ACTIVE" ? "فعال" : "غیرفعال"}</div>
            </div>
            <div className="rounded-2xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">مجموع واریزها و بازپرداخت‌ها</div>
              <div className="mt-3 text-lg font-black text-emerald-700">{money(data.summary.totalCredits)} تومان</div>
            </div>
            <div className="rounded-2xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">مجموع پرداخت‌ها</div>
              <div className="mt-3 text-lg font-black">{money(data.summary.totalDebits)} تومان</div>
            </div>
          </div>

          <div className="rounded-2xl border bg-card p-5">
            <div className="mb-3 flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary" />
              <h3 className="font-black text-sm">شارژ کیف پول از طریق زرین‌پال</h3>
            </div>
            <div className="mb-3 flex flex-wrap gap-2">
              {data.limits.suggested.map((value) => (
                <Button key={value} size="sm" type="button" variant={amountValue === value ? "default" : "outline"} onClick={() => setAmount(String(value))}>
                  {money(value)} تومان
                </Button>
              ))}
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex-1">
                <Input inputMode="numeric" type="number" min={data.limits.minimum} max={data.limits.maximum} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="مبلغ به تومان" />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  حداقل {money(data.limits.minimum)} و حداکثر {money(data.limits.maximum)} تومان
                </p>
              </div>
              <Button type="button" disabled={!validAmount || topup.isPending || data.wallet.status !== "ACTIVE"} onClick={() => topup.mutate()} className="sm:min-w-44">
                <CreditCard className="h-4 w-4" /> {topup.isPending ? "در حال اتصال..." : "ادامه و پرداخت"}
              </Button>
            </div>
            <p className="mt-3 text-[11px] leading-6 text-muted-foreground">پس از بازگشت از درگاه، پرداخت در سرور تأیید می‌شود؛ صرف بازگشت از درگاه به معنی شارژ کیف پول نیست.</p>
          </div>

          <div className="rounded-2xl border bg-card p-5">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <select className="h-9 rounded-lg border bg-background px-2 text-xs" value={type} onChange={e => { setType(e.target.value); setPage(1); }} aria-label="نوع تراکنش">
                <option value="">همه انواع</option>
                <option value="DEPOSIT">شارژ</option><option value="RESERVATION_PAYMENT">پرداخت رزرو</option><option value="REFUND">بازپرداخت</option><option value="ADMIN_CREDIT">افزایش توسط مدیر</option><option value="ADMIN_DEBIT">کاهش توسط مدیر</option>
              </select>
              <select className="h-9 rounded-lg border bg-background px-2 text-xs" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} aria-label="وضعیت تراکنش">
                <option value="">همه وضعیت‌ها</option><option value="POSTED">ثبت‌شده</option><option value="PENDING">در انتظار</option><option value="FAILED">ناموفق</option><option value="REVERSED">برگشت‌خورده</option>
              </select>
              <JalaliDateRange
                from={from}
                to={to}
                onFrom={(nextDate) => { setFrom(nextDate); setPage(1); }}
                onTo={(nextDate) => { setTo(nextDate); setPage(1); }}
                className="w-full sm:w-auto"
              />
              <Button size="sm" variant="ghost" onClick={() => { setType(""); setStatus(""); setFrom(""); setTo(""); setPage(1); }}>پاک کردن فیلترها</Button>
            </div>
            {data.transactions.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">هنوز تراکنشی در کیف پول شما ثبت نشده است.</div>
            ) : (
              <div className="space-y-2">
                {data.transactions.map((item) => {
                  const incoming = item.creditAmount > 0;
                  const value = incoming ? item.creditAmount : item.debitAmount;
                  return (
                    <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
                      <span className={incoming ? "grid h-9 w-9 place-items-center rounded-full bg-emerald-500/10 text-emerald-700" : "grid h-9 w-9 place-items-center rounded-full bg-muted text-foreground"}>
                        {incoming ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold">{TYPE_LABELS[item.type] ?? item.type}</div>
                        <div className="mt-1 truncate text-[11px] text-muted-foreground">{item.description}</div>
                        <div className="mt-1 text-[10px] text-muted-foreground">{faDateTime(item.createdAt)}</div>
                      </div>
                      <div className="text-left">
                        <div className={incoming ? "text-sm font-black text-emerald-700" : "text-sm font-black"} dir="ltr">
                          {incoming ? "+" : "−"}{money(value)} تومان
                        </div>
                        <div className="mt-1 text-[10px] text-muted-foreground">موجودی پس از تراکنش: {money(item.balanceAfter)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {data.pagination.totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between border-t pt-3">
                <Button size="sm" variant="outline" disabled={page <= 1 || walletQuery.isFetching} onClick={() => setPage(p => Math.max(1, p - 1))}>صفحه قبل</Button>
                <span className="text-xs text-muted-foreground">صفحه {faNum(data.pagination.page)} از {faNum(data.pagination.totalPages)} · {faNum(data.pagination.total)} تراکنش</span>
                <Button size="sm" variant="outline" disabled={page >= data.pagination.totalPages || walletQuery.isFetching} onClick={() => setPage(p => Math.min(data.pagination.totalPages, p + 1))}>صفحه بعد</Button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
