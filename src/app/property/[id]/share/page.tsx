"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Download, Copy, Share2, Send } from "lucide-react";
import { toast } from "sonner";
import { BrandLoader } from "@/components/loading/BrandLoader";

/**
 * Share page (Ashtrak-gozaresh) for a published listing:
 *  - QR code of the canonical URL
 *  - story (1080x1920) and square (1080x1080) downloadable images rendered
 *    client-side on canvas from REAL listing data
 *  - copy link + native share + Telegram/WhatsApp targets
 */

type ShareData = {
  id: string; code: string; title: string; city: string | null;
  price: string; url: string; image: string | null; qrSvg: string;
};

const BRAND = "ویلاسنتو";

export default function PropertySharePage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<ShareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const qrImgRef = useRef<HTMLImageElement | null>(null);
  const photoRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    let alive = true;
    api.get<ShareData>(`/api/properties/${params.id}/share`)
      .then((d) => {
        if (!alive) return;
        setData(d);
        // preload QR raster (SVG → <img> via data URI, same-origin safe)
        const qr = new window.Image();
        qr.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(d.qrSvg)));
        qr.onload = () => { qrImgRef.current = qr; };
        // preload cover photo
        if (d.image) {
          const ph = new window.Image();
          ph.crossOrigin = "anonymous";
          ph.src = d.image;
          ph.onload = () => { photoRef.current = ph; };
        }
      })
      .catch((e: Error) => setError(e.message));
    return () => { alive = false; };
  }, [params.id]);

  const draw = (w: number, h: number): HTMLCanvasElement | null => {
    if (!data) return null;
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    // gradient background
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#0f172a"); g.addColorStop(1, "#1d4ed8");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // photo block
    const pad = Math.round(w * 0.06);
    const photoH = Math.round(h * (w === h ? 0.5 : 0.42));
    const photoW = w - pad * 2;
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(pad, pad, photoW, photoH);
    if (photoRef.current) {
      try {
        const img = photoRef.current;
        const scale = Math.max(photoW / img.width, photoH / img.height);
        const iw = img.width * scale, ih = img.height * scale;
        ctx.drawImage(img, pad + (photoW - iw) / 2, pad + (photoH - ih) / 2, iw, ih);
      } catch { /* CORS — leave the placeholder */ }
    } else {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(pad, pad, photoW, photoH);
    }
    // title + city + price
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillStyle = "#ffffff";
    const titleSize = Math.round(w * 0.045);
    ctx.font = `bold ${titleSize}px Vazirmatn, Tahoma, sans-serif`;
    const words = data.title.split(" ");
    let line = ""; let y = pad + photoH + titleSize * 1.6;
    const maxW = w - pad * 2;
    for (const word of words) {
      const test = line ? line + " " + word : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, w - pad, y); y += titleSize * 1.5; line = word;
        if (y > h - w * 0.42) break;
      } else line = test;
    }
    if (line) ctx.fillText(line, w - pad, y);
    ctx.font = `${Math.round(titleSize * 0.72)}px Vazirmatn, Tahoma, sans-serif`;
    ctx.fillStyle = "#cbd5e1";
    y += titleSize * 1.35;
    ctx.fillText(`${data.city ? data.city + " — " : ""}کد آگهی ${data.code}`, w - pad, y);
    ctx.font = `bold ${Math.round(titleSize * 0.95)}px Vazirmatn, Tahoma, sans-serif`;
    ctx.fillStyle = "#fbbf24";
    y += titleSize * 1.5;
    ctx.fillText(data.price, w - pad, y);
    // QR (bottom-left)
    const qrSize = Math.round(w * 0.24);
    const qrX = pad, qrY = h - qrSize - pad;
    if (qrImgRef.current) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(qrX - 8, qrY - 8, qrSize + 16, qrSize + 16);
      ctx.drawImage(qrImgRef.current, qrX, qrY, qrSize, qrSize);
    }
    // brand (bottom-right)
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.round(w * 0.05)}px Vazirmatn, Tahoma, sans-serif`;
    ctx.fillText(BRAND, w - pad - ctx.measureText(BRAND).width, h - pad - qrSize * 0.05);
    ctx.font = `${Math.round(w * 0.028)}px Vazirmatn, Tahoma, sans-serif`;
    ctx.fillStyle = "#94a3b8";
    const host = data.url.replace(/^https?:\/\//, "").split("/")[0];
    ctx.fillText(host, w - pad - ctx.measureText(host).width * 1.0 - 8, h - pad + Math.round(w * 0.02));
    return canvas;
  };

  const download = (kind: "story" | "square") => {
    const canvas = kind === "story" ? draw(1080, 1920) : draw(1080, 1080);
    if (!canvas) { toast.error("ساخت تصویر ممکن نشد"); return; }
    canvas.toBlob((blob) => {
      if (!blob) { toast.error("ساخت فایل تصویر ناموفق بود"); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `vilasento-${data?.code ?? "share"}-${kind === "story" ? "story" : "post"}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success("تصویر دانلود شد");
    }, "image/png");
  };

  const copyLink = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.url);
      toast.success("لینک کپی شد");
    } catch {
      toast.error("کپی ناموفق بود");
    }
  };

  const nativeShare = async () => {
    if (!data) return;
    if (navigator.share) {
      try { await navigator.share({ title: data.title, url: data.url }); } catch { /* user cancelled */ }
    } else {
      copyLink();
    }
  };

  if (error) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center" dir="rtl">
        <h1 className="text-lg font-bold">اشتراک‌گذاری ممکن نیست</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error}</p>
      </div>
    );
  }
  if (!data) {
    return <BrandLoader label="در حال آماده‌سازی کارت آگهی…" />;
  }

  const telegram = `https://t.me/share/url?url=${encodeURIComponent(data.url)}&text=${encodeURIComponent(data.title)}`;
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(data.title + " — " + data.url)}`;

  return (
    <div className="mx-auto max-w-lg px-4 py-10" dir="rtl">
      <h1 className="text-xl font-bold">اشتراک‌گذاری آگهی</h1>
      <p className="mt-1 text-sm text-muted-foreground">{data.title} ({data.code})</p>

      <div className="mt-5 rounded-xl border bg-card p-4">
        <div className="flex items-start gap-4">
          <div
            className="h-32 w-32 shrink-0 rounded-lg border bg-white p-1"
            // QR SVG از سرور (خود دامنه) — امن
            dangerouslySetInnerHTML={{ __html: data.qrSvg }}
          />
          <div className="min-w-0 text-sm">
            <div className="font-semibold">{data.price}</div>
            <div dir="ltr" className="mt-1 break-all text-xs text-muted-foreground">{data.url}</div>
            <p className="mt-2 text-xs text-muted-foreground">
              اسکن QR مستقیماً آگهی را روی گوشی مخاطب باز می‌کند.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={copyLink}><Copy className="ml-1 h-4 w-4" /> کپی لینک</Button>
        <Button onClick={nativeShare}><Share2 className="ml-1 h-4 w-4" /> اشتراک‌گذاری</Button>
        <a href={telegram} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center justify-center rounded-lg border text-sm hover:bg-muted">
          <Send className="ml-1 h-4 w-4" /> تلگرام
        </a>
        <a href={whatsapp} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center justify-center rounded-lg border text-sm hover:bg-muted">
          واتس‌اپ
        </a>
        <Button variant="secondary" onClick={() => download("story")}><Download className="ml-1 h-4 w-4" /> استوری (۱۰۸۰×۱۹۲۰)</Button>
        <Button variant="secondary" onClick={() => download("square")}><Download className="ml-1 h-4 w-4" /> پست (۱۰۸۰×۱۰۸۰)</Button>
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        تصویرها همین‌جا در مرورگر شما از دادهٔ واقعی آگهی ساخته می‌شوند؛ هیچ چیزی روی سرور ذخیره نمی‌شود.
      </p>
    </div>
  );
}
