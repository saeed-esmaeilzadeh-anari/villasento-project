"use client";

/**
 * Public opt-in landing — /marketing/subscribe
 * Consent-first acquisition: the owner themselves submits their number and
 * ticks the consent checkbox; the submission records a full consent ledger
 * entry (source, policy version, ip/ua evidence). No consent = no lead.
 */

import { useState } from "react";
import { CONSENT_POLICY_VERSION } from "@/lib/marketing/constants";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { CheckCircle2, Sparkles, ShieldCheck } from "lucide-react";

export default function MarketingSubscribePage() {
  const [form, setForm] = useState({ phone: "", fullName: "", city: "مشهد", propertyType: "باغ ویلا", listingUrl: "" });
  const [consent, setConsent] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const res = await fetch("/api/marketing/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ...form, consentAccepted: consent }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "ثبت انجام نشد");
      setDone(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خطا در ثبت");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center px-4 py-10">
      <Card className="border-primary/15 shadow-lg shadow-primary/5">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><Sparkles className="h-6 w-6" /></div>
          <CardTitle className="text-lg font-black">ثبت رایگان آگهی ویلا در ویلاسنتو</CardTitle>
          <CardDescription>
            شماره‌تان را ثبت کنید تا راهنمای رایگان ثبت آگهی برایتان ارسال شود.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-500" />
              <p className="text-sm font-bold">ثبت شد!</p>
              <p className="text-xs leading-6 text-muted-foreground">
                از حمایت شما متشکریم. در صورت تمایل هر زمان می‌توانید با لینک لغو اشتراک پیام‌ها، دریافت پیام را متوقف کنید.
              </p>
            </div>
          ) : (
            <div className="grid gap-3">
              <div><Label htmlFor="sub-phone">شماره موبایل *</Label><Input id="sub-phone" dir="ltr" inputMode="tel" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="09123456789" /></div>
              <div><Label htmlFor="sub-name">نام (اختیاری)</Label><Input id="sub-name" value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label htmlFor="sub-city">شهر</Label><Input id="sub-city" value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} /></div>
                <div><Label htmlFor="sub-pt">نوع ملک</Label><Input id="sub-pt" value={form.propertyType} onChange={(e) => setForm((f) => ({ ...f, propertyType: e.target.value }))} /></div>
              </div>
              <div><Label htmlFor="sub-url">لینک آگهی فعلی (اختیاری)</Label><Input id="sub-url" dir="ltr" value={form.listingUrl} onChange={(e) => setForm((f) => ({ ...f, listingUrl: e.target.value }))} /></div>
              <label className="flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-xs leading-6" htmlFor="sub-consent">
                <Checkbox id="sub-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-1" />
                <span>
                  با تأیید این کادر <b>رضایت می‌دهم</b> ویلاسنتو پیام‌های بازاریابی مربوط به ثبت آگهی برایم ارسال کند.
                  هر زمان می‌توانم از طریق لینک لغو اشتراک، دریافت پیام را متوقف کنم. (نسخه {CONSENT_POLICY_VERSION})
                </span>
              </label>
              <Button onClick={submit} disabled={busy || !consent || form.phone.trim().length < 10}>
                {busy ? "در حال ثبت…" : "ثبت رضایت و درخواست راهنما"}
              </Button>
              <p className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground"><ShieldCheck className="h-3 w-3" /> رضایت شما با زمان، منبع و نسخه متن ذخیره و محافظت می‌شود.</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
