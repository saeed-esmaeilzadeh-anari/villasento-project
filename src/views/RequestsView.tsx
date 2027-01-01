"use client";

import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useSeo } from "@/lib/seo";
import { faNum, faDateTime, shortMoney, TRANSACTION_TYPE_LABELS, PROPERTY_TYPE_LABELS } from "@/lib/fa";
import { useAuth } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, ErrorState } from "@/components/site/misc";
import { PlusCircle, RotateCcw, Inbox, Handshake, Loader2, Clock3 } from "lucide-react";
import { toast } from "sonner";

/**
 * بازار معکوس (Reverse market) — customers publish what they are looking for;
 * owners/agents of published listings introduce matching properties.
 */

type RequestItem = {
  id: string; name: string; phone: string;
  transactionTypeLabel: string; propertyTypeLabel: string;
  city: string | null; region: string | null;
  minPrice: number | null; maxPrice: number | null;
  minSize: number | null; minBedrooms: number | null;
  description: string; statusLabel: string;
  offersCount: number; createdAt: string; mine?: boolean;
};

type RequestsResponse = { items: RequestItem[]; total: number; page: number; totalPages: number };

type MyRequest = RequestItem & {
  offers?: {
    id: string; status: string; message: string; createdAt: string; offerer: string;
    property: { id: string; code: string; title: string; url: string; price: string; image: string | null };
  }[];
};

type MyListingOption = { id: string; title: string; status: string };

function priceText(item: RequestItem): string {
  const parts: string[] = [];
  if (item.minPrice != null) parts.push("از " + shortMoney(item.minPrice));
  if (item.maxPrice != null) parts.push("تا " + shortMoney(item.maxPrice));
  return parts.length ? parts.join(" ") : "بدون سقف قیمت";
}

export function RequestsView() {
  const { me, openAuth } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [tt, setTt] = useState<string>("all");
  const [type, setType] = useState<string>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [mineOpen, setMineOpen] = useState(false);

  useSeo({
    title: "بازار معکوس املاک | درخواست ملک | ویلاسنتو",
    description: "آنچه دنبالش هستید را اعلام کنید؛ مالکان و مشاوران معتبر ویلاسنتو ملک هم‌خوان را به شما معرفی می‌کنند.",
    path: "/requests",
  });

  const queryKey = useMemo(() => ["requests", page, tt, type], [page, tt, type]);
  const { data, isLoading, isError, refetch } = useQuery<RequestsResponse>({
    queryKey,
    queryFn: () =>
      api.get<RequestsResponse>(
        `/api/requests?page=${page}&${tt !== "all" ? "tt=" + tt + "&" : ""}${type !== "all" ? "type=" + type : ""}`
      ),
  });

  const myRequests = useQuery<{ items: MyRequest[] }>({
    queryKey: ["my-requests"],
    queryFn: () => api.get<{ items: MyRequest[] }>("/api/me/requests"),
    enabled: !!me,
  });

  const myOptions = useQuery<{ items: MyListingOption[] }>({
    queryKey: ["my-listing-options"],
    queryFn: () => api.get<{ items: MyListingOption[] }>("/api/me/listings?pageSize=50"),
    enabled: !!me,
  });

  const respond = useMutation({
    mutationFn: (v: { requestId: string; offerId: string; action: "ACCEPT" | "REJECT" }) =>
      api.post(`/api/requests/${v.requestId}/offers`, { offerId: v.offerId, action: v.action }),
    onSuccess: () => {
      toast.success("پاسخ شما ثبت شد");
      qc.invalidateQueries({ queryKey: ["my-requests"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">بازار معکوس املاک</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            اول شما بگویید چه می‌خواهید؛ بعد مالکان و مشاوران ملک هم‌خوان معرفی می‌کنند.
          </p>
        </div>
        <div className="flex gap-2">
          {me && (
            <Button variant="outline" onClick={() => setMineOpen(true)}>
              <Inbox className="ml-1 h-4 w-4" /> درخواست‌های من
            </Button>
          )}
          <Button onClick={() => (me ? setCreateOpen(true) : openAuth())}>
            <PlusCircle className="ml-1 h-4 w-4" /> ثبت درخواست ملک
          </Button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
        <Select value={tt} onValueChange={(v) => { setTt(v); setPage(1); }}>
          <SelectTrigger className="w-44"><SelectValue placeholder="نوع معامله" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">همهٔ معامله‌ها</SelectItem>
            {Object.entries(TRANSACTION_TYPE_LABELS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={type} onValueChange={(v) => { setType(v); setPage(1); }}>
          <SelectTrigger className="w-44"><SelectValue placeholder="نوع ملک" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">همهٔ ملک‌ها</SelectItem>
            {Object.entries(PROPERTY_TYPE_LABELS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">
          {data ? `${faNum(data.total)} درخواست باز` : ""}
        </span>
      </div>

      {isError ? (
        <ErrorState title="دریافت درخواست‌ها ناموفق بود" onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="mt-6 space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />)}</div>
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={<RotateCcw />}
          title="هنوز درخواستی ثبت نشده است"
          desc="اولین نفر باشید: مشخصات ملک موردنظر را ثبت کنید تا مالکان و مشاوران آن را معرفی کنند."
        />
      ) : (
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          {data.items.map((r) => (
            <article key={r.id} className="rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{r.propertyTypeLabel}</Badge>
                  <Badge variant="outline">{r.transactionTypeLabel}</Badge>
                  {r.city && <span className="text-sm text-muted-foreground">{r.city}{r.region ? ` — ${r.region}` : ""}</span>}
                </div>
                <span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3 w-3" />{faDateTime(r.createdAt)}</span>
              </div>
              <div className="mt-2 font-semibold">{priceText(r)}{r.minBedrooms ? ` · ${faNum(r.minBedrooms)}+ خوابه` : ""}{r.minSize ? ` · ${faNum(r.minSize)}+ متر` : ""}</div>
              {r.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{r.description}</p>}
              <div className="mt-3 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">مشتری: {r.name}</span>
                <Badge variant="outline">{faNum(r.offersCount)} پیشنهاد</Badge>
              </div>
            </article>
          ))}
        </div>
      )}

      {data && data.totalPages > 1 && (
        <div className="mt-6 flex justify-center gap-2">
          {Array.from({ length: Math.min(data.totalPages, 7) }, (_, i) => i + 1).map((p) => (
            <Button key={p} size="sm" variant={p === page ? "default" : "outline"} onClick={() => setPage(p)}>{faNum(p)}</Button>
          ))}
        </div>
      )}

      <CreateRequestDialog open={createOpen} onOpenChange={setCreateOpen} />
      <MyRequestsDialog
        open={mineOpen}
        onOpenChange={setMineOpen}
        items={myRequests.data?.items ?? []}
        loading={myRequests.isLoading}
        failed={myRequests.isError}
        onRetry={() => myRequests.refetch()}
        onRespond={(offerId, action, requestId) => respond.mutate({ requestId, offerId, action })}
        responding={respond.isPending}
      />
      {/* keep listing options warm for the offer flow inside dialog */}
      <MyOptionsWarmup enabled={!!me} items={myOptions.data?.items ?? []} />
    </div>
  );
}

function MyOptionsWarmup({ enabled, items }: { enabled: boolean; items: MyListingOption[] }) {
  if (!enabled) return null;
  return (
    <div hidden data-my-listings={items.length ? "1" : "0"}>
      {items.slice(0, 1).map((i) => <span key={i.id} hidden>{i.title}</span>)}
    </div>
  );
}

function CreateRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [form, setForm] = useState({
    name: "", phone: "", transactionType: "SALE", propertyType: "VILLA",
    cityId: "", minPrice: "", maxPrice: "", minSize: "", minBedrooms: "", description: "",
  });
  const create = useMutation({
    mutationFn: () => {
      const numOrNull = (v: string) => (v ? Number(v.replace(/[^\d]/g, "")) : null);
      return api.post<{ id: string }>("/api/requests", {
        name: form.name,
        phone: form.phone.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))),
        transactionType: form.transactionType,
        propertyType: form.propertyType,
        minPrice: numOrNull(form.minPrice),
        maxPrice: numOrNull(form.maxPrice),
        minSize: numOrNull(form.minSize),
        minBedrooms: form.minBedrooms ? Number(form.minBedrooms) : null,
        description: form.description,
      });
    },
    onSuccess: () => {
      toast.success("درخواست شما ثبت شد؛ به‌محض معرفی ملک هم‌خوان مطلع می‌شوید");
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg" dir="rtl">
        <DialogHeader>
          <DialogTitle>ثبت درخواست ملک</DialogTitle>
          <DialogDescription>
            مشخصات ملک موردنظر را ثبت کنید؛ مشاوران و مالکان ویلاسنتو ملک هم‌خوان را به شما معرفی می‌کنند.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="rq-name">نام شما</Label><Input id="rq-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="نام و نام خانوادگی" /></div>
            <div><Label htmlFor="rq-phone">موبایل</Label><Input id="rq-phone" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="09xxxxxxxxx" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>نوع معامله</Label>
              <Select value={form.transactionType} onValueChange={(v) => setForm({ ...form, transactionType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(TRANSACTION_TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>نوع ملک</Label>
              <Select value={form.propertyType} onValueChange={(v) => setForm({ ...form, propertyType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PROPERTY_TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="rq-min">حداقل قیمت (تومان)</Label><Input id="rq-min" dir="ltr" inputMode="numeric" value={form.minPrice} onChange={(e) => setForm({ ...form, minPrice: e.target.value })} placeholder="اختیاری" /></div>
            <div><Label htmlFor="rq-max">حداکثر قیمت (تومان)</Label><Input id="rq-max" dir="ltr" inputMode="numeric" value={form.maxPrice} onChange={(e) => setForm({ ...form, maxPrice: e.target.value })} placeholder="اختیاری" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="rq-size">حداقل متراژ</Label><Input id="rq-size" dir="ltr" inputMode="numeric" value={form.minSize} onChange={(e) => setForm({ ...form, minSize: e.target.value })} placeholder="اختیاری" /></div>
            <div><Label htmlFor="rq-bed">حداقل خواب</Label><Input id="rq-bed" dir="ltr" inputMode="numeric" value={form.minBedrooms} onChange={(e) => setForm({ ...form, minBedrooms: e.target.value })} placeholder="اختیاری" /></div>
          </div>
          <div>
            <Label htmlFor="rq-desc">توضیحات</Label>
            <Textarea id="rq-desc" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="مثلاً: دسترسی خوب، سند تک‌برگ، حیاط دار…" />
          </div>
          <Button disabled={create.isPending || !form.name || !form.phone} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 className="ml-1 h-4 w-4 animate-spin" /> : <PlusCircle className="ml-1 h-4 w-4" />}
            ثبت درخواست
          </Button>
          <p className="text-xs text-muted-foreground">
            شمارهٔ شما فقط برای مالکان/مشاورانِ ملک‌هایی که پیشنهاد می‌پذیرند نمایش داده می‌شود.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MyRequestsDialog(props: {
  open: boolean; onOpenChange: (v: boolean) => void;
  items: MyRequest[]; loading: boolean;
  onRespond: (offerId: string, action: "ACCEPT" | "REJECT", requestId: string) => void;
  responding: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const { open, onOpenChange, items, loading } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl" dir="rtl">
        <DialogHeader>
          <DialogTitle>درخواست‌های من و پیشنهادهای دریافتی</DialogTitle>
        </DialogHeader>
        {props.failed ? (
          <ErrorState title="دریافت درخواست‌های شما ناموفق بود" onRetry={props.onRetry} compact />
        ) : loading ? (
          <div className="py-8 text-center text-sm text-muted-foreground">در حال بارگذاری…</div>
        ) : items.length === 0 ? (
          <EmptyState icon={<Inbox />} title="درخواستی ثبت نکرده‌اید" desc="از صفحهٔ بازار معکوس می‌توانید درخواست ملک ثبت کنید." />
        ) : (
          <div className="space-y-4">
            {items.map((r) => (
              <div key={r.id} className="rounded-xl border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{r.propertyTypeLabel}</Badge>
                    <Badge variant="outline">{r.transactionTypeLabel}</Badge>
                    <Badge variant={r.statusLabel === "باز" ? "default" : "outline"}>{r.statusLabel}</Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">{faDateTime(r.createdAt)}</span>
                </div>
                <div className="mt-2 text-sm font-semibold">{priceText(r)}</div>
                {r.description && <p className="mt-1 text-sm text-muted-foreground">{r.description}</p>}

                {(r.offers?.length ?? 0) > 0 && (
                  <div className="mt-3 space-y-2">
                    <div className="text-sm font-semibold">پیشنهادها ({faNum(r.offers!.length)})</div>
                    {r.offers!.map((o) => (
                      <div key={o.id} className="rounded-lg border bg-muted/30 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <a href={o.property.url.startsWith("/") ? "/#" + o.property.url : o.property.url} className="text-sm font-medium hover:underline">
                            {o.property.title} <span className="text-xs text-muted-foreground">({o.property.code})</span>
                          </a>
                          <span className="text-sm">{o.property.price}</span>
                        </div>
                        {o.message && <p className="mt-1 text-xs text-muted-foreground">{o.message}</p>}
                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">معرفی‌کننده: {o.offerer}</span>
                          {o.status === "SENT" ? (
                            <div className="flex gap-2">
                              <Button size="sm" disabled={props.responding} onClick={() => props.onRespond(o.id, "ACCEPT", r.id)}>پذیرش</Button>
                              <Button size="sm" variant="outline" disabled={props.responding} onClick={() => props.onRespond(o.id, "REJECT", r.id)}>رد</Button>
                            </div>
                          ) : (
                            <Badge variant={o.status === "ACCEPTED" ? "default" : "outline"}>
                              {o.status === "ACCEPTED" ? "پذیرفته‌شده" : "ردشده"}
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {r.statusLabel === "باز" && (r.offers?.length ?? 0) === 0 && (
                  <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                    <Handshake className="h-3 w-3" /> هنوز پیشنهادی دریافت نشده؛ مالکان و مشاوران از داشبورد خود می‌توانند ملک معرفی کنند.
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
