"use client";

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Link, navigate, useRoute } from "@/lib/router";
import { faNum, faDateTime, shortMoney, TRANSACTION_TYPE_LABELS, LISTING_STATUS_LABELS, LISTING_STATUS_COLORS } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { JalaliDateRange } from "@/components/site/JalaliDatePicker";
import { Search, Star, Trash2, Eye, Send, Archive, Ban, UserCheck, Pencil, AlertTriangle, RefreshCcw, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type AdminListing = {
  id: string; code: string; title: string; transactionType: string;
  status: string; rejectionReason: string | null;
  city: string; province: string;
  host: { id: string; fullName: string | null; phone: string; isHostVerified: boolean };
  agent: { id: string; fullName: string } | null;
  salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
  image: string | null; viewCount: number; isFeatured: boolean;
  visitsCount: number; favoritesCount: number;
  publishedAt: string | null; expiresAt: string | null; createdAt: string;
};

/** جستجوی عنوان/کد با Debounce ۴۰۰ms — با هر حرف درخواست زده نمی‌شود. */
function useDebouncedValue(value: string, delay = 400): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function ListingsSection() {
  const qc = useQueryClient();
  const route = useRoute();
  const requestedStatus = route.params.get("status");
  const [status, setStatus] = useState(
    () => requestedStatus && requestedStatus in LISTING_STATUS_LABELS ? requestedStatus : "ALL",
  );
  useEffect(() => {
    const nextStatus = route.params.get("status");
    setStatus(nextStatus && nextStatus in LISTING_STATUS_LABELS ? nextStatus : "ALL");
  }, [route.params]);

  const changeStatusFilter = (nextStatus: string) => {
    setStatus(nextStatus);
    navigate(
      nextStatus === "ALL" ? "/admin/listings" : `/admin/listings?status=${encodeURIComponent(nextStatus)}`,
      { replace: true, keepScroll: true },
    );
  };
  const [tt, setTt] = useState("ALL");
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 400);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rejectTarget, setRejectTarget] = useState<AdminListing | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [detail, setDetail] = useState<AdminListing | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminListing | null>(null);

  const query = useQuery({
    queryKey: ["admin-listings", status, tt, debouncedQ, from, to],
    queryFn: () => api.get<{ items: AdminListing[] }>(`/api/admin/properties?status=${status}&tt=${tt}&q=${encodeURIComponent(debouncedQ)}&from=${from}&to=${to}`),
  });
  const { data, isLoading } = query;
  const queryError = query.isError && query.error instanceof Error ? query.error.message : "خطای نامشخص در دریافت آگهی‌ها";

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-listings"] });
    qc.invalidateQueries({ queryKey: ["admin-overview"] });
    qc.invalidateQueries({ queryKey: ["admin-charts"] });
  };

  const act = useMutation({
    mutationFn: (p: { action: string; id: string; reason?: string; featured?: boolean; to?: string }) =>
      api.post("/api/admin/properties", p),
    onSuccess: (_r, p) => {
      toast.success(
        p.action === "delete" ? "آگهی حذف شد"
          : p.action === "toggle-featured" ? (p.featured ? "آگهی ویژه شد" : "ویژه بودن آگهی لغو شد")
            : "عملیات انجام شد",
      );
      invalidate();
      setRejectTarget(null);
      setRejectReason("");
      setDetail(null);
      setDeleteTarget(null);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  /** Loading فقط برای ردیف در حال اجرا — بقیه ردیف‌ها فعال می‌مانند. */
  const isRowPending = (id: string) => act.isPending && act.variables?.id === id;

  const nextStatusOptions: Record<string, { to: string; label: string }[]> = {
    PENDING: [{ to: "PUBLISHED", label: "تأیید و انتشار" }, { to: "APPROVED", label: "تأیید بدون انتشار" }, { to: "REJECTED", label: "رد آگهی" }],
    APPROVED: [{ to: "PUBLISHED", label: "انتشار" }, { to: "REJECTED", label: "رد" }, { to: "ARCHIVED", label: "بایگانی" }],
    PUBLISHED: [{ to: "APPROVED", label: "لغو انتشار" }, { to: "ARCHIVED", label: "بایگانی" }],
    REJECTED: [{ to: "PENDING", label: "بازگشت به بررسی" }, { to: "ARCHIVED", label: "بایگانی" }],
    EXPIRED: [{ to: "PUBLISHED", label: "انتشار مجدد" }, { to: "ARCHIVED", label: "بایگانی" }],
    ARCHIVED: [{ to: "PUBLISHED", label: "انتشار" }, { to: "PENDING", label: "ارسال به بررسی" }],
    DRAFT: [],
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center rounded-2xl border bg-card p-3">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pr-9" placeholder="جستجوی عنوان / کد آگهی…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={status} onValueChange={changeStatusFilter}>
          <SelectTrigger size="sm" className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">همه وضعیت‌ها</SelectItem>
            {Object.entries(LISTING_STATUS_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={tt} onValueChange={setTt}>
          <SelectTrigger size="sm" className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">همه معامله‌ها</SelectItem>
            {Object.entries(TRANSACTION_TYPE_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <JalaliDateRange from={from} to={to} onFrom={setFrom} onTo={setTo} className="flex-1 min-w-52" presets />
        <span className="text-xs text-muted-foreground">{query.isSuccess && data ? `${faNum(data.items.length)} نتیجه` : ""}</span>
      </div>

      {/* چهار وضعیت مستقل: Loading / Error / Empty (فقط روی موفقیت) / Success */}
      {isLoading ? (
        <div className="space-y-3">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
      ) : query.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" role="alert">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">دریافت فهرست آگهی‌ها ناموفق بود</p>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">{queryError}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
              <RefreshCcw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} /> تلاش مجدد
            </Button>
          </div>
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyStateInline title="آگهی‌ای با این فیلترها یافت نشد" />
      ) : (
        <div className="space-y-3">
          {data!.items.map((l) => {
            const rowPending = isRowPending(l.id);
            return (
            <div key={l.id} className={cn("rounded-2xl border bg-card p-4 flex flex-col md:flex-row md:items-center gap-4", rowPending && "opacity-60")}>
              <span className="w-full md:w-24 h-20 rounded-xl bg-muted overflow-hidden shrink-0">
                {l.image ? <img src={l.image} alt={l.title} className="h-full w-full object-cover" /> : <span className="grid place-items-center h-full text-xs text-muted-foreground">—</span>}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={cn("border text-[10px]", LISTING_STATUS_COLORS[l.status])}>{LISTING_STATUS_LABELS[l.status] ?? l.status}</Badge>
                  <span className="text-[10px] text-muted-foreground">{l.code}</span>
                  <span className="text-[10px] text-muted-foreground">· {TRANSACTION_TYPE_LABELS[l.transactionType]}</span>
                  {l.isFeatured && <Badge className="bg-amber-500 text-white border-amber-500 text-[10px]">ویژه</Badge>}
                </div>
                <Link to={`/property/${l.id}`} className="font-bold text-sm mt-1.5 line-clamp-1 hover:text-primary block">{l.title}</Link>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground mt-1.5">
                  <span>{l.province}، {l.city}</span>
                  <span>ثبت‌کننده: {l.host.fullName ?? l.host.phone} {l.host.isHostVerified && "✓"}</span>
                  {l.agent && <span className="flex items-center gap-1"><UserCheck className="h-3 w-3" /> مشاور: {l.agent.fullName}</span>}
                  <span>{faNum(l.viewCount)} بازدید</span>
                  <span className="font-bold text-primary">{shortMoney(l.salePrice ?? l.rahnAmount ?? l.rentAmount ?? 0)}</span>
                  <span>ثبت: {faDateTime(l.createdAt)}</span>
                </div>
                {l.status === "REJECTED" && l.rejectionReason && (
                  <p className="text-[11px] text-red-600 mt-1.5">دلیل رد: {l.rejectionReason}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {(nextStatusOptions[l.status] ?? []).map((o) => (
                  <Button
                    key={o.to}
                    size="sm"
                    variant={o.to === "PUBLISHED" ? "default" : o.to === "REJECTED" ? "destructive" : "outline"}
                    disabled={rowPending}
                    onClick={() => {
                      if (o.to === "REJECTED") setRejectTarget(l);
                      else act.mutate({ action: "set-status", id: l.id, to: o.to });
                    }}
                  >
                    {o.to === "REJECTED" ? <Ban className="h-3.5 w-3.5" /> : o.to === "PUBLISHED" ? <Send className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                    {o.label}
                  </Button>
                ))}
                <Button
                  size="sm" variant={l.isFeatured ? "secondary" : "outline"}
                  disabled={rowPending}
                  onClick={() => act.mutate({ action: "toggle-featured", id: l.id, featured: !l.isFeatured })}
                  aria-label={l.isFeatured ? "لغو ویژه بودن آگهی" : "ویژه‌کردن آگهی"}
                  title={l.isFeatured ? "لغو ویژه بودن آگهی" : "ویژه‌کردن آگهی"}
                >
                  <Star className={cn("h-3.5 w-3.5", l.isFeatured && "fill-amber-500 text-amber-500")} />
                </Button>
                {l.transactionType === "STAY" ? (
                  <Button size="sm" variant="outline" disabled={rowPending} onClick={() => navigate(`/host/stays?adminEdit=${encodeURIComponent(l.id)}`)}>
                    <Pencil className="h-3.5 w-3.5" /> ویرایش اقامتگاه
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={rowPending} onClick={() => navigate(`/new-listing/${l.id}`)}>
                    <Pencil className="h-3.5 w-3.5" /> ویرایش
                  </Button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="ghost" disabled={rowPending} aria-label="عملیات بیشتر"><MoreHorizontal className="h-3.5 w-3.5" /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onClick={() => setDetail(l)}>
                      <Eye className="h-3.5 w-3.5" /> جزئیات آگهی
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setDeleteTarget(l)} className="text-red-600 focus:text-red-700">
                      <Trash2 className="h-3.5 w-3.5" /> حذف قطعی آگهی
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            );
          })}
        </div>
      )}

      <Dialog open={!!rejectTarget} onOpenChange={(v) => !v && setRejectTarget(null)}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle>رد آگهی</DialogTitle>
            <DialogDescription className="line-clamp-1">{rejectTarget?.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="دلیل رد (برای نمایش به ثبت‌کننده)…" />
            <Button
              className="w-full" variant="destructive"
              disabled={!rejectReason.trim() || act.isPending}
              onClick={() => rejectTarget && act.mutate({ action: "reject", id: rejectTarget.id, reason: rejectReason })}
            >
              {act.isPending && rejectTarget && isRowPending(rejectTarget.id) ? "در حال ثبت…" : "ثبت رد آگهی"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* حذف قطعی با تأیید استاندارد و نمایش اطلاعات آگهی */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent dir="rtl" className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><Trash2 className="h-4 w-4 text-destructive" /> حذف قطعی آگهی</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <span className="block">این عملیات قابل بازگشت نیست. آگهی زیر برای همیشه حذف می‌شود:</span>
                <span className="block rounded-lg bg-muted/60 px-3 py-2 text-xs">
                  <b className="block line-clamp-1 text-foreground">{deleteTarget?.title}</b>
                  <span className="text-muted-foreground" dir="ltr">کد: {deleteTarget?.code}</span>
                  {deleteTarget?.city ? <span className="block text-muted-foreground">{deleteTarget.province}، {deleteTarget.city}</span> : null}
                </span>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) act.mutate({ action: "delete", id: deleteTarget.id });
              }}
            >
              {act.isPending ? "در حال حذف…" : "حذف قطعی"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!detail} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent className="max-w-lg" dir="rtl">
          <DialogHeader>
            <DialogTitle className="line-clamp-2">{detail?.title}</DialogTitle>
            <DialogDescription>کد: {detail?.code}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="text-sm space-y-2.5">
              <Row label="وضعیت" value={LISTING_STATUS_LABELS[detail.status] ?? detail.status} />
              <Row label="نوع معامله" value={TRANSACTION_TYPE_LABELS[detail.transactionType]} />
              <Row label="قیمت" value={shortMoney(detail.salePrice ?? detail.rahnAmount ?? detail.rentAmount ?? 0)} />
              <Row label="موقعیت" value={`${detail.province}، ${detail.city}`} />
              <Row label="ثبت‌کننده" value={`${detail.host.fullName ?? "—"} (${faNum(detail.host.phone)})`} />
              <Row label="مشاور" value={detail.agent?.fullName ?? "تخصیص نیافته"} />
              <Row label="بازدید / علاقه‌مندی" value={`${faNum(detail.viewCount)} / ${faNum(detail.favoritesCount)}`} />
              <Row label="انتشار" value={detail.publishedAt ? faDateTime(detail.publishedAt) : "—"} />
              <Row label="انقضا" value={detail.expiresAt ? faDateTime(detail.expiresAt) : "—"} />
              <Link to={`/property/${detail.id}`} className="text-xs text-primary hover:underline inline-block">مشاهده صفحه آگهی</Link>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-bold">{value}</span>
    </div>
  );
}

export function EmptyStateInline({ title }: { title: string }) {
  return <div className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground">{title}</div>;
}
