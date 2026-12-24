"use client";

/**
 * Public one-click unsubscribe — /marketing/unsubscribe?t=<token>
 * Reads the token from the message link, asks for the phone (typed, not
 * pre-filled from the URL — the token alone is verified server-side),
 * revokes consent and applies immediate global suppression.
 */

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ShieldCheck, CheckCircle2 } from "lucide-react";

export default function MarketingUnsubscribePage() {
  // Token is read from the raw URL on the client (no useSearchParams —
  // avoids a Suspense boundary requirement during static prerender).
  const [token, setToken] = useState("");
  const [phone, setPhone] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("t");
      if (t) setToken(t.slice(0, 43));
    } catch {
      /* non-browser context */
    }
  }, []);

  async function submit() {
    setBusy(true);
    try {
      const res = await fetch("/api/marketing/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ phone, token }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; status?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "لغو اشتراک انجام نشد");
      setDone(data?.status ?? "UNSUBSCRIBED");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خطا");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center px-4 py-10">
      <Card>
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-600"><ShieldCheck className="h-6 w-6" /></div>
          <CardTitle className="text-lg font-black">لغو اشتراک پیام‌های بازاریابی</CardTitle>
          <CardDescription>شماره موبایل خود را وارد کنید؛ لغو اشتراک فوری و سراسری است.</CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-500" />
              <p className="text-sm font-bold">لغو اشتراک ثبت شد</p>
              <p className="text-xs leading-6 text-muted-foreground">دیگر هیچ پیام بازاریابی از ویلاسنتو دریافت نخواهید کرد.</p>
            </div>
          ) : (
            <div className="grid gap-3">
              <div><Label htmlFor="unsub-phone">شماره موبایل *</Label><Input id="unsub-phone" dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09123456789" /></div>
              {!token && (
                <div><Label htmlFor="unsub-token">کد لینک لغو اشتراک *</Label><Input id="unsub-token" dir="ltr" value={token} onChange={(e) => setToken(e.target.value)} /></div>
              )}
              <Button onClick={submit} disabled={busy || phone.trim().length < 10 || token.length < 10}>
                {busy ? "در حال پردازش…" : "لغو اشتراک"}
              </Button>
              <p className="text-center text-[10px] text-muted-foreground">این لینک از داخل پیام‌های ویلاسنتو در اختیار شماست.</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
