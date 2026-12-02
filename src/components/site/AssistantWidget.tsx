"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Bot, Send, X, Loader2 } from "lucide-react";

/**
 * ویجت شناور «دستیار ویلاسنتو» — چت فارسی با RAG روی آگهی‌های واقعی.
 * فقط در صفحات عمومی نمایش داده می‌شود (نه پنل‌ها).
 */

type Msg = { role: "user" | "bot"; text: string; links?: { title: string; url: string }[] };

const WELCOME: Msg = {
  role: "bot",
  text:
    "سلام! من دستیار ویلاسنتو هستم 🤖\n" +
    "بنویسید چه ملکی می‌خواهید؛ مثلاً:\n" +
    "«ویلا تا ۵ میلیارد در رضویه»\n" +
    "«باغ‌ویلا برای فروش با ۲ خواب»\n" +
    "«اجاره روزانه ویلا با استخر»",
};

function toLinks(items: { title: string; url: string }[] | undefined, limit = 6) {
  return (items ?? []).slice(0, limit);
}

export function AssistantWidget() {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  // hide on admin/host/account panels — the widget is a public surface
  const isPanel = pathname.startsWith("/host") || pathname.startsWith("/admin") || pathname.startsWith("/account") ||
    pathname.startsWith("/new-listing") || pathname.startsWith("/stay/") || pathname.includes("/share");

  const send = useMutation({
    mutationFn: (message: string) =>
      api.post<{ reply: string; items: { title: string; url: string; code: string }[] }>("/api/assistant", { message }),
    onSuccess: (res) => {
      setMsgs((m) => [...m, { role: "bot", text: res.reply, links: toLinks(res.items) }]);
      setTimeout(() => listRef.current?.scrollTo({ top: 9e6, behavior: "smooth" }), 50);
    },
    onError: (e: Error) => {
      setMsgs((m) => [...m, { role: "bot", text: "ارتباط با دستیار برقرار نشد؛ لطفاً چند لحظه بعد دوباره تلاش کنید." }]);
      void e;
    },
  });

  useEffect(() => {
    if (open) setTimeout(() => listRef.current?.scrollTo({ top: 9e6 }), 50);
  }, [open]);

  if (isPanel) return null;

  const submit = () => {
    const text = input.trim();
    if (!text || send.isPending) return;
    setMsgs((m) => [...m, { role: "user", text }]);
    setInput("");
    send.mutate(text.slice(0, 1000));
  };

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label="باز کردن دستیار هوشمند"
          className="fixed bottom-4 left-4 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:scale-105"
        >
          <Bot className="h-6 w-6" />
          <span className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-background bg-emerald-500" />
        </button>
      )}
      {open && (
        <div className="fixed bottom-4 left-4 z-50 flex h-[28rem] w-[21rem] flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl sm:h-[32rem]" dir="rtl">
          <div className="flex items-center justify-between border-b bg-primary px-3 py-2 text-primary-foreground">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Bot className="h-5 w-5" /> دستیار ویلاسنتو
            </div>
            <button aria-label="بستن دستیار" onClick={() => setOpen(false)}><X className="h-4 w-4" /></button>
          </div>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
            {msgs.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-start" : "justify-end")}>
                <div
                  className={cn(
                    "max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 leading-6",
                    m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"
                  )}
                >
                  {m.text}
                  {m.links && m.links.length > 0 && (
                    <div className="mt-2 space-y-1 border-t pt-2" style={{ borderColor: "rgb(0 0 0 / 0.08)" }}>
                      {m.links.map((l) => (
                        <a key={l.url} href={"/#" + l.url} className="block truncate text-xs font-semibold text-primary hover:underline">
                          ▸ {l.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {send.isPending && (
              <div className="flex justify-end">
                <div className="flex items-center gap-2 rounded-2xl bg-muted px-3 py-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> در حال بررسی آگهی‌های واقعی…
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t p-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
              placeholder="مثلاً: ویلا تا ۵ میلیارد در سنتو…"
              className="h-9 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-primary"
              aria-label="پیام به دستیار"
              maxLength={1000}
            />
            <Button size="icon" aria-label="ارسال" disabled={send.isPending || !input.trim()} onClick={submit}>
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <p className="border-t px-3 py-1.5 text-[10px] text-muted-foreground">
            پاسخ‌ها فقط از آگهی‌های واقعی منتشرشده ساخته می‌شود؛ جایگزین کارشناس املاک نیست.
          </p>
        </div>
      )}
    </>
  );
}
