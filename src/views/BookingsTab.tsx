"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Clock3, MapPin, RefreshCcw, Receipt, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { faDate, faDateTime, faNum, shortMoney } from "@/lib/fa";
import { EmptyState } from "@/components/site/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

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
  if (booking.payments?.some((payment) => payment.status === "PAID")) return "پرداخت‌شده";
  if (booking.payments?.some((payment) => payment.status === "PENDING")) return "تراکنش در انتظار پرداخت";
  if (booking.payments?.some((payment) => payment.status === "FAILED")) return "پرداخت ناموفق";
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

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.patch<{ id: string; status: string }>(`/api/bookings/${id}`, { action: "cancel" }),
    onSuccess: () => {
      toast.success("رزرو با موفقیت لغو شد");
      void queryClient.invalidateQueries({ queryKey: ["my-bookings"] });
    },
    onError: (error) => toast.error((error as Error).message || "لغو رزرو ناموفق بود"),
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
            const paid = booking.payments?.some((payment) => payment.status === "PAID") ?? false;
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
                      <span>مبلغ: <b className="text-foreground">{shortMoney(booking.totalAmount)}</b></span>
                      <span className="text-muted-foreground">وضعیت پرداخت: {paymentLabel(booking)}</span>
                    </div>

                    <p className="text-[10px] text-muted-foreground">ثبت درخواست: {faDateTime(booking.createdAt)}</p>
                  </div>

                  <div className="flex shrink-0 flex-row items-center justify-between gap-2 border-t pt-3 md:w-40 md:flex-col md:items-end md:justify-start md:border-r md:border-t-0 md:pr-4 md:pt-0">
                    {canCancel(booking.status) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="w-full text-red-700 hover:bg-red-50 hover:text-red-800"
                        disabled={cancelMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`آیا از لغو رزرو ${booking.code} مطمئن هستید؟`)) cancelMutation.mutate(booking.id);
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5" /> لغو رزرو
                      </Button>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">عملیات دیگری برای این رزرو در دسترس نیست</span>
                    )}
                    <span className="text-[10px] text-muted-foreground">وضعیت پرداخت: {paid ? "موفق" : paymentLabel(booking)}</span>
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
    </section>
  );
}
