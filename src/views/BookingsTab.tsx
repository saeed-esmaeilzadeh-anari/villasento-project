"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Clock3, MapPin, RefreshCcw, Receipt, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { faDate, faDateTime, faNum, money } from "@/lib/fa";
import { EmptyState } from "@/components/site/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Wallet, CreditCard } from "lucide-react";

type MyBooking = {
  id: string;
  code: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  baseAmount: number;
  cleaningFee: number;
  discountAmount: number;
  totalAmount: number;
  status: string;
  expiresAt: string | null;
  createdAt: string;
  property: {
    id: string;
    slug: string | null;
    title: string;
    city: { name: string } | null;
    images: { url: string }[];
  };
  payments: { id: string; amount: number; status: string; createdAt: string }[];
  financialPayments?: { id: string; amount: number; status: string; gateway: string; createdAt: string }[];
  review: { id: string } | null;
};

type BookingFilter = "ALL" | "UPCOMING" | "PAST";

const FILTERS: { value: BookingFilter; label: string }[] = [
  { value: "ALL", label: "همه رزروها" },
  { value: "UPCOMING", label: "پیشِ‌رو و در انتظار" },
  { value: "PAST", label: "گذشته و لغوشده" },
];

const STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: "در انتظار پرداخت",
  PENDING_APPROVAL: "در انتظار تأیید میزبان",
  CONFIRMED: "تأیید شده",
  COMPLETED: "تکمیل شده",
  REJECTED: "رد شده",
  CANCELLED: "لغو شده",
  EXPIRED: "مهلت رزرو پایان یافته",
};

const STATUS_STYLES: Record<string, string> = {
  PENDING_PAYMENT: "border-amber-200 bg-amber-50 text-amber-800",
  PENDING_APPROVAL: "border-blue-200 bg-blue-50 text-blue-800",
  CONFIRMED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  COMPLETED: "border-slate-200 bg-slate-50 text-slate-700",
  REJECTED: "border-red-200 bg-red-50 text-red-700",
  CANCELLED: "border-slate-200 bg-slate-50 text-slate-600",
  EXPIRED: "border-orange-200 bg-orange-50 text-orange-800",
};

function paymentLabel(booking: MyBooking): string {
  if (booking.financialPayments?.some((payment) => ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"].includes(payment.status)) || booking.payments?.some((payment) => payment.status === "PAID")) return "پرداخت‌شده";
  if (booking.financialPayments?.some((payment) => payment.status === "PENDING") || booking.payments?.some((payment) => payment.status === "PENDING")) return "تراکنش در انتظار پرداخت";
  if (booking.financialPayments?.some((payment) => ["FAILED", "CANCELLED"].includes(payment.status)) || booking.payments?.some((payment) => payment.status === "FAILED")) return "پرداخت ناموفق";
  if (booking.status === "PENDING_PAYMENT") return "پرداخت انجام نشده";
  return "—";
}

function canCancel(status: string): boolean {
  return ["PENDING_PAYMENT", "PENDING_APPROVAL", "CONFIRMED"].includes(status);
}

export function BookingsTab() {
  const [filter, setFilter] = useState<BookingFilter>("ALL");
  const queryClient = useQueryClient();

  const bookingsQuery = useQuery({
    queryKey: ["my-bookings", filter],
    queryFn: () => api.get<MyBooking[]>(`/api/bookings?tab=${filter}`),
    retry: 1,
    staleTime: 0,
  });

  const onlinePaymentMutation = useMutation({
    mutationFn: (bookingId: string) => api.post<{ redirectUrl: string | null }>("/api/payments", { action: "start", bookingId, idempotencyKey: crypto.randomUUID() }),
    onSuccess: (result) => {
      if (result.redirectUrl) window.location.assign(result.redirectUrl);
      else { toast.success("این پرداخت قبلاً تکمیل شده است"); void queryClient.invalidateQueries({ queryKey: ["my-bookings"] }); }
    },
    onError: (error) => toast.error((error as Error).message || "ایجاد پرداخت ناموفق بود"),
  });
  const walletPaymentMutation = useMutation({
    mutationFn: (bookingId: string) => api.post<{ success: boolean }>("/api/wallet", { action: "pay-booking", bookingId, idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      toast.success("پرداخت از کیف پول انجام شد");
      void queryClient.invalidateQueries({ queryKey: ["my-bookings"] });
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
    },
    onError: (error) => toast.error((error as Error).message || "پرداخت از کیف پول ناموفق بود"),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.patch<{ id: string; status: string }>(`/api/bookings/${id}`, { action: "cancel" }),
    onSuccess: () => {
      toast.success("رزرو با موفقیت لغو شد");
      setPreviewFor(null);
      void queryClient.invalidateQueries({ queryKey: ["my-bookings"] });
    },
    onError: (error) => toast.error((error as Error).message || "لغو رزرو ناموفق بود"),
  });

  // پیش‌نمایش شفاف لغو: قبل از تأیید، جریمه و مبلغ بازگشتی را نشان می‌دهد
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const previewQuery = useQuery({
    queryKey: ["cancel-preview", previewFor],
    queryFn: () => api.get<CancelPreviewT>(`/api/bookings/${previewFor}/cancel-preview`),
    enabled: !!previewFor,
  });

  const bookings = bookingsQuery.data ?? [];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-black text-base">رزروهای من</h2>
          <p className="mt-1 text-xs text-muted-foreground">درخواست‌های رزرو ثبت‌شده با حساب کاربری شما</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void bookingsQuery.refetch()} disabled={bookingsQuery.isFetching}>
          <RefreshCcw className={cn("h-3.5 w-3.5", bookingsQuery.isFetching && "animate-spin")} />
          به‌روزرسانی
        </Button>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="فیلتر رزروها">
        {FILTERS.map((item) => (
          <Button
            key={item.value}
            type="button"
            size="sm"
            variant={filter === item.value ? "default" : "outline"}
            aria-pressed={filter === item.value}
            onClick={() => setFilter(item.value)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {bookingsQuery.isLoading ? (
        <div className="space-y-3" aria-live="polite">
          {[1, 2].map((item) => <div key={item} className="h-36 animate-pulse rounded-2xl border bg-muted/40" />)}
        </div>
      ) : bookingsQuery.isError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-center" role="alert">
          <p className="text-sm font-bold text-red-800">دریافت رزروها ناموفق بود.</p>
          <p className="mt-1 text-xs text-red-700">اتصال به سرور را بررسی کنید و دوباره تلاش کنید.</p>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => void bookingsQuery.refetch()}>
            تلاش مجدد
          </Button>
        </div>
      ) : bookings.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-10 w-10" />}
          title={filter === "PAST" ? "رزروی در سوابق شما نیست" : "هنوز رزروی ثبت نکرده‌اید"}
          desc={filter === "PAST" ? "رزروهای تکمیل‌شده، لغوشده یا منقضی‌شده در این بخش نمایش داده می‌شوند." : "پس از ثبت درخواست رزرو، کد و وضعیت آن را در همین بخش مشاهده خواهید کرد."}
          action={<a href="/stay" className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-xs font-bold text-primary-foreground">مشاهده اقامتگاه‌ها</a>}
        />
      ) : (
        <div className="space-y-3">
          {bookings.map((booking) => {
            const image = booking.property.images?.[0]?.url;
            const href = `/stay/${encodeURIComponent(booking.property.slug || booking.property.id)}`;

            return (
              <article key={booking.id} className="overflow-hidden rounded-2xl border bg-card">
                <div className="flex flex-col gap-4 p-4 md:flex-row">
                  <a href={href} className="h-36 w-full shrink-0 overflow-hidden rounded-xl bg-muted md:h-28 md:w-36" aria-label={`مشاهده ${booking.property.title}`}>
                    {image ? (
                      <img src={image} alt={booking.property.title} className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <span className="grid h-full place-items-center text-xs text-muted-foreground">بدون تصویر</span>
                    )}
                  </a>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={cn("border", STATUS_STYLES[booking.status] ?? "border-muted bg-muted text-foreground")}>
                        {STATUS_LABELS[booking.status] ?? booking.status}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">کد رزرو: <b dir="ltr" className="font-mono">{booking.code}</b></span>
                    </div>

                    <a href={href} className="block font-black text-sm leading-6 hover:text-primary">
                      {booking.property.title}
                    </a>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {faDate(booking.checkIn)} تا {faDate(booking.checkOut)}</span>
                      <span>{faNum(booking.nights)} شب</span>
                      <span>{faNum(booking.adults + booking.children)} مهمان</span>
                      {booking.property.city?.name && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {booking.property.city.name}</span>}
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      <span>مبلغ: <b className="text-foreground">{money(booking.totalAmount)} تومان</b></span>
                      <span className="text-muted-foreground">وضعیت پرداخت: {paymentLabel(booking)}</span>
                    </div>

                    <p className="text-[10px] text-muted-foreground">ثبت درخواست: {faDateTime(booking.createdAt)}</p>
                  </div>

                  <div className="flex shrink-0 flex-row items-center justify-between gap-2 border-t pt-3 md:w-40 md:flex-col md:items-end md:justify-start md:border-r md:border-t-0 md:pr-4 md:pt-0">
                    {booking.status === "PENDING_PAYMENT" && (
                      <div className="flex w-full flex-col gap-2">
                        <Button type="button" size="sm" className="w-full" disabled={onlinePaymentMutation.isPending || walletPaymentMutation.isPending} onClick={() => onlinePaymentMutation.mutate(booking.id)}>
                          <CreditCard className="h-3.5 w-3.5" /> پرداخت آنلاین
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="w-full" disabled={onlinePaymentMutation.isPending || walletPaymentMutation.isPending} onClick={() => walletPaymentMutation.mutate(booking.id)}>
                          <Wallet className="h-3.5 w-3.5" /> پرداخت از کیف پول
                        </Button>
                      </div>
                    )}
                    {canCancel(booking.status) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="w-full text-red-700 hover:bg-red-50 hover:text-red-800"
                        disabled={cancelMutation.isPending}
                        onClick={() => setPreviewFor(booking.id)}
                      >
                        <XCircle className="h-3.5 w-3.5" /> لغو رزرو
                      </Button>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">عملیات دیگری برای این رزرو در دسترس نیست</span>
                    )}
                  </div>
                </div>

                {booking.status === "PENDING_PAYMENT" && (
                  <div className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-4 py-3 text-[11px] leading-6 text-amber-900">
                    <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      درخواست شما در پایگاه داده ثبت شده است، اما تا تکمیل پرداخت رزرو قطعی نیست.
                      {booking.expiresAt ? (
                        <> ظرفیت تا <b>{faDateTime(booking.expiresAt)}</b> برای شما نگه داشته می‌شود؛ پس از پایان مهلت، رزرو منقضی و ظرفیت آزاد خواهد شد.</>
                      ) : " مهلت نگه‌داشت ظرفیت در این رزرو مشخص نشده است."}
                    </div>
                  </div>
                )}
                {booking.status === "EXPIRED" && (
                  <div className="border-t bg-muted/50 px-4 py-2.5 text-[11px] text-muted-foreground">
                    مهلت پرداخت این درخواست پایان یافته و ظرفیت آن دیگر نگه داشته نمی‌شود.
                  </div>
                )}
                {booking.status === "PENDING_APPROVAL" && (
                  <div className="border-t bg-blue-50 px-4 py-2.5 text-[11px] text-blue-800">
                    پرداخت ثبت شده و درخواست در انتظار تأیید میزبان است.
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    <CancelPreviewDialog
        open={!!previewFor}
        onClose={() => setPreviewFor(null)}
        preview={previewQuery.data}
        loading={previewQuery.isLoading}
        busy={cancelMutation.isPending}
        onConfirm={() => previewFor && cancelMutation.mutate(previewFor)}
      />
    </section>
  );
}

type CancelPreviewT = {
  canCancelNow: boolean; status: string; checkIn: string; daysToCheckIn: number;
  cancelPolicy: string; policyLabel: string;
  tiers: { untilDays: number; percent: number }[];
  penaltyPercent: number; penaltyAmount: number; refundAmount: number; paidAmount: number;
};

function CancelPreviewDialog({ open, onClose, preview, loading, busy, onConfirm }: {
  open: boolean; onClose: () => void; preview: CancelPreviewT | undefined; loading: boolean;
  busy: boolean; onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle>بررسی شرایط لغو رزرو</DialogTitle>
          <DialogDescription>بر اساس سیاست لغو میزبان؛ پیش از تأیید، دقیقاً بدانید چه مبلغی بازمی‌گردد.</DialogDescription>
        </DialogHeader>
        {loading || !preview ? (
          <div className="py-6 text-center text-sm text-muted-foreground">در حال محاسبهٔ شرایط…</div>
        ) : !preview.canCancelNow ? (
          <p className="rounded-lg bg-muted p-3 text-sm">این رزرو در وضعیت فعلی قابل لغو نیست.</p>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2">
              <span>سیاست لغو</span>
              <span className="font-bold">{preview.policyLabel}</span>
            </div>
            <div className="flex items-center justify-between px-3">
              <span>فاصله تا ورود</span>
              <span className="font-bold">{faNum(Math.max(0, preview.daysToCheckIn))} شب</span>
            </div>
            {preview.penaltyAmount > 0 ? (
              <>
                <div className="flex items-center justify-between rounded-lg bg-amber-500/10 px-3 py-2 text-amber-800">
                  <span>جریمهٔ لغو ({faNum(preview.penaltyPercent)}٪)</span>
                  <span className="font-bold">{money(preview.penaltyAmount)} تومان</span>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-emerald-500/10 px-3 py-2 text-emerald-800">
                  <span>مبلغ بازگشتی</span>
                  <span className="font-bold">{money(preview.refundAmount)} تومان</span>
                </div>
              </>
            ) : (
              <div className="rounded-lg bg-emerald-500/10 px-3 py-2 text-emerald-800">
                لغو این رزرو جریمه‌ای ندارد؛ {preview.paidAmount > 0 ? `${money(preview.paidAmount)} تومان به‌طور کامل بازمی‌گردد.` : "مبلغی پرداخت نشده است."}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>انصراف</Button>
              <Button type="button" variant="destructive" onClick={onConfirm} disabled={busy}>
                {busy ? "در حال لغو…" : "تأیید لغو رزرو"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
