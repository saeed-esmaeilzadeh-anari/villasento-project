"use client";

/**
 * اشتراک‌گذاری مقاله: کپی لینک، واتساپ، تلگرام — ساده و بدون سرویس خارجی.
 */

import { useState } from "react";
import { toast } from "sonner";
import { Link2, MessageCircle, Send } from "lucide-react";

export function ShareRow({ title }: { title: string }) {
  const [busy, setBusy] = useState(false);

  const copyLink = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const url = `${window.location.origin}${window.location.pathname}`;
      if (navigator.share) {
        await navigator.share({ title, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast.success("لینک مقاله کپی شد", { duration: 1500 });
      }
    } catch {
      /* کاربر لغو کرد */
    } finally {
      setBusy(false);
    }
  };

  const url = typeof window !== "undefined" ? window.location.pathname : "";
  const shareText = encodeURIComponent(`${title} | بلاگ ویلاسنتو`);

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="اشتراک‌گذاری مقاله">
      <span className="text-xs font-bold text-muted-foreground">اشتراک‌گذاری:</span>
      <button
        onClick={copyLink}
        className="flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Link2 className="h-3.5 w-3.5" /> کپی لینک
      </button>
      {/* واتساپ و تلگرام فقط با مسیر واقعی صفحه ساخته می‌شوند — در SSR مسیر خالی است */}
      <a
        href={url ? `https://wa.me/?text=${shareText}%20${encodeURIComponent(url)}` : undefined}
        onClick={(e) => { if (!url) { e.preventDefault(); copyLink(); } }}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors hover:border-emerald-500/50 hover:text-emerald-600"
      >
        <MessageCircle className="h-3.5 w-3.5" /> واتساپ
      </a>
      <a
        href={url ? `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${shareText}` : undefined}
        onClick={(e) => { if (!url) { e.preventDefault(); copyLink(); } }}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors hover:border-sky-500/50 hover:text-sky-600"
      >
        <Send className="h-3.5 w-3.5" /> تلگرام
      </a>
    </div>
  );
}
