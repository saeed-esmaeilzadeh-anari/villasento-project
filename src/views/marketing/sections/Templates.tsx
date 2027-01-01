"use client";

/** زیربخش «قالب پیام» — ویرایش متن با پلیس‌هولدرهای مجاز + پاورقی لغو اشتراک. */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faDateTime } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/site/misc";
import { LayoutTemplate, Plus, Pencil } from "lucide-react";
import type { TemplateRow } from "../types";

export function TemplatesSection() {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<{ id?: string; name: string; body: string; footer: string } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["marketing-templates"],
    queryFn: () => api.get<TemplateRow[]>("/api/admin/marketing?view=templates"),
  });

  const save = useMutation({
    mutationFn: () => api.post("/api/admin/marketing", {
      action: "template.save",
      data: edit?.id ? { id: edit.id, name: edit.name, body: edit.body, unsubscribeFooter: edit.footer } : { name: edit?.name, body: edit?.body, unsubscribeFooter: edit?.footer },
    }),
    onSuccess: () => { toast.success("قالب ذخیره شد"); setEdit(null); qc.invalidateQueries({ queryKey: ["marketing-templates"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggle = useMutation({
    mutationFn: (p: { id: string; enabled: boolean }) => api.post("/api/admin/marketing", { action: "template.toggle", id: p.id, data: { enabled: p.enabled } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["marketing-templates"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border bg-card p-4">
        <div>
          <h3 className="text-sm font-bold">قالب‌های پیام بازاریابی</h3>
          <p className="mt-1 text-[11px] text-muted-foreground">
            پلیس‌هولدرهای مجاز: <code dir="ltr" className="rounded bg-muted px-1">{"{{firstName}}"}</code> <code dir="ltr" className="rounded bg-muted px-1">{"{{city}}"}</code> <code dir="ltr" className="rounded bg-muted px-1">{"{{propertyType}}"}</code> <code dir="ltr" className="rounded bg-muted px-1">{"{{websiteUrl}}"}</code> و <code dir="ltr" className="rounded bg-muted px-1">{"{{unsubscribeUrl}}"}</code> در پاورقی.
          </p>
        </div>
        <Button size="sm" onClick={() => setEdit({ name: "", body: "", footer: "\n\n—\nاگر تمایل به دریافت پیام‌های ویلاسنتو ندارید، لغو اشتراک: {{unsubscribeUrl}}" })}><Plus className="h-4 w-4" /> قالب جدید</Button>
      </div>

      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : !data || data.length === 0 ? (
        <EmptyState icon={<LayoutTemplate className="h-6 w-6" />} title="قالبی وجود ندارد" />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {data.map((t) => (
            <li key={t.id} className="rounded-2xl border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold">{t.name}</span>
                    {t.isDefault && <Badge>پیش‌فرض</Badge>}
                    <Badge variant={t.enabled ? "default" : "secondary"}>{t.enabled ? "فعال" : "غیرفعال"}</Badge>
                  </div>
                  <div className="mt-1 text-[10px] text-muted-foreground" dir="ltr">{t.key} — {faDateTime(t.updatedAt.slice(0, 16).replace("T", " "))}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Switch checked={t.enabled} onCheckedChange={(v) => toggle.mutate({ id: t.id, enabled: v })} aria-label="فعال/غیرفعال قالب" />
                  <Button aria-label="ویرایش" size="sm" variant="outline" onClick={() => setEdit({ id: t.id, name: t.name, body: t.body, footer: t.unsubscribeFooter })}><Pencil className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
              <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-muted/50 p-3 text-xs leading-6">{t.body}</pre>
              {t.unsubscribeFooter && <pre className="mt-1 whitespace-pre-wrap text-[10px] text-muted-foreground">{t.unsubscribeFooter}</pre>}
              <div className="mt-2 text-[10px] text-muted-foreground">پلیس‌هولدرهای شناسایی‌شده: {t.detectedPlaceholders.join("، ") || "—"}</div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "ویرایش قالب" : "قالب جدید"}</DialogTitle>
            <DialogDescription>پلیس‌هولدرهای غیرمجاز در سمت سرور رد می‌شوند. اطلاعات شخصی از پیش‌نمایش‌های واقعی ساخته نمی‌شود.</DialogDescription>
          </DialogHeader>
          {edit && (
            <div className="grid gap-3">
              <div><Label htmlFor="tpl-name">نام قالب *</Label><Input id="tpl-name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
              <div><Label htmlFor="tpl-body">متن پیام *</Label><Textarea id="tpl-body" rows={7} className="leading-7" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></div>
              <div><Label htmlFor="tpl-footer">پاورقی لغو اشتراک</Label><Textarea id="tpl-footer" rows={2} value={edit.footer} onChange={(e) => setEdit({ ...edit, footer: e.target.value })} /></div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>انصراف</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || !edit?.name || !edit?.body}>ذخیره</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
