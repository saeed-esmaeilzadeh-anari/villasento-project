// ──────────────────────────── keywords ────────────────────────────

function KeywordsTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const items = d.opportunities.items;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-muted-foreground leading-5">
          فرصت‌ها فقط از کوئری‌های واقعی Search Console و موجودی واقعی آگهی‌ها ساخته می‌شوند؛
          هیچ حجم جست‌وجو یا رتبه‌ای تخمین زده نمی‌شود.
          <div className="mt-1">جدید: {faNum(d.opportunities.counts.NEW ?? 0)} | پذیرفته‌شده: {faNum(d.opportunities.counts.ACCEPTED ?? 0)} | ردشده: {faNum(d.opportunities.counts.DISMISSED ?? 0)}</div>
        </div>
        <Button size="sm" onClick={() => action.mutate({ action: "sync-now" })} disabled={action.isPending}>
          <RefreshCw className="h-4 w-4" /> به‌روزرسانی از Search Console
        </Button>
      </div>

      {!items.length ? (
        <div className="rounded-2xl border bg-card p-6 text-xs text-muted-foreground">
          هنوز فرصتی ثبت نشده است. اتصال Search Console و اجرای همگام‌سازی لازم است؛ در نبود دادهٔ گوگل، فرصت‌های مبتنی بر موجودی واقعی آگهی‌ها نمایش داده می‌شوند.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((op) => (
            <div key={op.id} className={"rounded-2xl border bg-card p-4 space-y-2 " + (op.status === "DISMISSED" ? "opacity-60" : "")}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[10px] font-bold">
                  اولویت {faNum(op.priority)}
                </span>
                {op.intent && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px]">{INTENT_LABEL[op.intent] ?? op.intent}</span>}
                {op.area && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px]">{op.area}</span>}
                <span className={"rounded-full px-2 py-0.5 text-[10px] " + (op.source === "GSC" ? "bg-sky-100 text-sky-700" : "bg-amber-100 text-amber-700")}>
                  {op.source === "GSC" ? "دادهٔ واقعی Search Console" : "بر اساس موجودی واقعی آگهی‌ها"}
                </span>
                {op.aiEnhanced && <span className="rounded-full bg-violet-100 text-violet-700 px-2 py-0.5 text-[10px]">توضیح هوش مصنوعی</span>}
                {op.status === "ACCEPTED" && <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px]">پذیرفته‌شده</span>}
              </div>
              {op.query && <div className="text-sm font-black">{op.query}</div>}
              <div className="text-xs text-muted-foreground leading-6">{op.aiExplanation ?? op.priorityExplanation}</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums">
                <span>نمایش: <b>{num(op.impressions)}</b></span>
                <span>کلیک: <b>{num(op.clicks)}</b></span>
                <span>CTR: <b>{pct(op.ctr)}</b></span>
                <span>جایگاه: <b>{op.position != null ? num(op.position) : "—"}</b></span>
                {op.suggestedLanding && (
                  <a href={op.suggestedLanding} target="_blank" rel="noreferrer" className="text-primary inline-flex items-center gap-1">
                    صفحهٔ پیشنهادی (موجود در سایت) <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              {op.status === "NEW" && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "keyword.accept", id: op.id })}>پذیرش</Button>
                  <Button size="sm" variant="ghost" onClick={() => action.mutate({ action: "keyword.dismiss", id: op.id })}>نادیده</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────── seo assistant ────────────────────────────

function SeoTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const pending = d.suggestions.items.filter((s) => s.status === "PENDING");
  const decided = d.suggestions.items.filter((s) => s.status !== "PENDING");

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-muted-foreground leading-5">
          هیچ پیشنهادی خودکار اعمال نمی‌شود؛ هر مورد با ذخیرهٔ مقدار قبلی منتظر تصمیم شماست و پس از اعمال، نتیجه بررسی می‌شود.
          <div className="mt-1">در انتظار: {faNum(d.suggestions.pending)} | اعمال‌شده: {faNum(d.suggestions.applied)} | ناموفق: {faNum(d.suggestions.failed)}</div>
        </div>
        <Button size="sm" onClick={() => action.mutate({ action: "seo.generate-suggestions" })} disabled={action.isPending}>
          <Sparkles className="h-4 w-4" /> تحلیل و تولید پیشنهاد
        </Button>
      </div>

      {!pending.length ? (
        <div className="rounded-2xl border bg-card p-6 text-xs text-muted-foreground">در انتظار تصمیم، پیشنهادی وجود ندارد.</div>
      ) : (
        <div className="space-y-3">
          {pending.map((s) => (
            <div key={s.id} className="rounded-2xl border bg-card p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 font-bold">{SUGGESTION_KIND_LABEL[s.kind] ?? s.kind}</span>
                {s.aiEnhanced && <span className="rounded-full bg-violet-100 text-violet-700 px-2 py-0.5">هوش مصنوعی</span>}
                {s.targetUrl && <a href={s.targetUrl} target="_blank" rel="noreferrer" className="text-primary inline-flex items-center gap-1">مشاهدهٔ هدف <ExternalLink className="h-3 w-3" /></a>}
              </div>
              <div className="text-xs font-bold">{s.targetLabel}</div>
              <div className="text-[11px] text-muted-foreground leading-6">{s.rationale}</div>
              <div className="rounded-xl bg-muted p-3 text-xs leading-6 whitespace-pre-wrap">{s.proposedValue}</div>
              {s.originalValue && (
                <div className="text-[10px] text-muted-foreground">مقدار قبلی (برای بازگردانی محفوظ است): <span className="whitespace-pre-wrap">{s.originalValue.slice(0, 200)}</span></div>
              )}
              <div className="flex gap-2">
                <Button size="sm" onClick={() => action.mutate({ action: "seo.apply", id: s.id })} disabled={action.isPending || s.kind === "CONTENT_IDEA" || s.kind === "META_TITLE"}>
                  <CheckCircle2 className="h-4 w-4" /> اعمال
                </Button>
                <Button size="sm" variant="ghost" onClick={() => action.mutate({ action: "seo.reject", id: s.id })}>رد</Button>
                <Button size="sm" variant="ghost" onClick={() => action.mutate({ action: "seo.dismiss", id: s.id })}>نادیده</Button>
                {(s.kind === "CONTENT_IDEA" || s.kind === "META_TITLE") && (
                  <span className="text-[10px] text-muted-foreground self-center">این نوع فقط راهنماست و مستقیم اعمال نمی‌شود</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <div className="rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-2">تاریخچهٔ تصمیم‌ها</h3>
          <div className="space-y-1.5">
            {decided.slice(0, 10).map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 text-[11px] border-b pb-1.5 last:border-0">
                <span className="truncate">{SUGGESTION_KIND_LABEL[s.kind] ?? s.kind} — {s.targetLabel}</span>
                <span className={"shrink-0 rounded-full px-2 py-0.5 text-[10px] " +
                  (s.status === "APPLIED" ? "bg-emerald-100 text-emerald-700" : s.status === "FAILED" ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-500")}>
                  {SUGGESTION_STATUS_LABEL[s.status] ?? s.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ──────────────────────────── content ────────────────────────────

function ContentTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const [region, setRegion] = useState("");
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground leading-5">
            پیش‌نویس‌ها فقط از آمار واقعی آگهی‌های منتشرشدهٔ هر منطقه ساخته می‌شوند؛ بدون قیمت ساختگی، بدون آمار بی‌منبع و
            هرگز به‌صورت انبوه یا خودکار منتشر نمی‌شوند.
            <div className="mt-1">در انتظار بررسی: {faNum(d.drafts.pending)} | منتشرشده: {faNum(d.drafts.published)}</div>
          </div>
          <div className="flex gap-2 items-center">
            <Input className="max-w-[220px]" placeholder="نام منطقه (اختیاری)" value={region} onChange={(e) => setRegion(e.target.value)} />
            <Button size="sm" onClick={() => action.mutate({ action: "content.generate", data: { regionName: region || undefined } })} disabled={action.isPending}>
              <Sparkles className="h-4 w-4" /> تولید پیش‌نویس
            </Button>
          </div>
        </div>
      </div>

      {!d.drafts.items.length ? (
        <div className="rounded-2xl border bg-card p-6 text-xs text-muted-foreground">هنوز پیش‌نویسی وجود ندارد.</div>
      ) : (
        <div className="space-y-3">
          {d.drafts.items.map((draft) => (
            <DraftCard key={draft.id} draft={draft} action={action} />
          ))}
        </div>
      )}
    </div>
  );
}

function DraftCard({ draft, action }: { draft: Draft; action: ActionMutation }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border bg-card p-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-[10px]">
        <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 font-bold">{DRAFT_KIND_LABEL[draft.kind] ?? draft.kind}</span>
        <span className={"rounded-full px-2 py-0.5 " +
          (draft.status === "PUBLISHED" ? "bg-emerald-100 text-emerald-700" : draft.status === "REJECTED" ? "bg-red-100 text-red-700" : draft.status === "APPROVED" ? "bg-sky-100 text-sky-700" : "bg-muted text-muted-foreground")}>
          {DRAFT_STATUS_LABEL[draft.status] ?? draft.status}
        </span>
        {draft.aiEnhanced && <span className="rounded-full bg-violet-100 text-violet-700 px-2 py-0.5">نوشتهٔ هوش مصنوعی (بر اساس دادهٔ واقعی)</span>}
        {draft.regionName && <span className="rounded-full bg-muted px-2 py-0.5">{draft.regionName}</span>}
        <span className="text-muted-foreground">{faDateTime(draft.createdAt)}</span>
      </div>
      <div className="text-sm font-black">{draft.title}</div>
      <div className="text-xs text-muted-foreground">{draft.summary}</div>
      {open && (
        <div className="rounded-xl bg-muted p-3 text-xs leading-7 whitespace-pre-wrap max-h-96 overflow-y-auto">{draft.bodyMarkdown}</div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>{open ? "بستن متن" : "مشاهدهٔ متن"}</Button>
        {draft.status === "DRAFT" && (
          <>
            <Button size="sm" onClick={() => action.mutate({ action: "content.approve", id: draft.id })}>تأیید برای انتشار</Button>
            <Button size="sm" variant="ghost" onClick={() => action.mutate({ action: "content.reject", id: draft.id })}>رد</Button>
          </>
        )}
        {draft.status === "APPROVED" && (
          <Button size="sm" onClick={() => action.mutate({ action: "content.publish", id: draft.id })} disabled={action.isPending}>
            انتشار به‌عنوان مقاله
          </Button>
        )}
        {draft.status === "PUBLISHED" && draft.publishedArticleId && (
          <span className="text-[10px] text-emerald-700 self-center">منتشرشده در بخش مقاله‌ها</span>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────── campaigns ────────────────────────────

function CampaignsTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const [propertyId, setPropertyId] = useState("");
  const [postText, setPostText] = useState("");
  const [lastPostProperty, setLastPostProperty] = useState<string | null>(null);
  const linksQuery = useQuery({
    queryKey: ["admin", "growth-share-links"],
    queryFn: () => api.get<{ items: ShareLink[] }>("/api/admin/growth-share-links"),
  });

  // When a fresh AI/deterministic post arrives, load it into the editor once.
  const generatedText = action.isSuccess && typeof (action.data as { text?: string }).text === "string"
    ? (action.data as { text?: string }).text!
    : null;
  useEffect(() => {
    if (generatedText && propertyId && lastPostProperty !== propertyId) {
      setPostText(generatedText);
      setLastPostProperty(propertyId);
    }
  }, [generatedText, propertyId, lastPostProperty]);

  const daily = (d.shares?.daily ?? []).map((row) => ({ ...row, day: row.day.slice(5) }));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="font-black text-sm flex items-center gap-2">
          <Link2 className="h-4 w-4 text-primary" /> ساخت لینک اشتراک‌گذاری با UTM
        </h3>
        <div className="flex flex-wrap gap-2 items-center">
          <Input className="max-w-[280px]" placeholder="شناسهٔ آگهی (Property ID)" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} dir="ltr" />
          <Button size="sm" onClick={() => action.mutate({ action: "share.create", data: { propertyId: propertyId.trim() || undefined, channel: "LINK" } })}
            disabled={action.isPending || !propertyId.trim()}>
            ساخت لینک
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground leading-5">
          کلیک‌ها در مسیر /go/… فقط به‌صورت تجمیعی شمرده می‌شوند (بدون IP و بدون اطلاعات شخصی) و UTM به مقصد اضافه می‌شود.
        </p>
        {action.isSuccess && (action.data as { shareUrl?: string; code?: string })?.shareUrl && (
          <div className="rounded-xl bg-muted p-3 text-xs flex items-center gap-2 justify-between" dir="ltr">
            <code>{(action.data as { shareUrl?: string }).shareUrl}</code>
            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText((action.data as { shareUrl?: string }).shareUrl ?? ""); toast.success("کپی شد"); }}>
              کپی
            </Button>
          </div>
        )}
        {linksQuery.data?.items?.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-right py-2 font-medium">کد</th>
                  <th className="text-right py-2 font-medium">کانال</th>
                  <th className="text-right py-2 font-medium">برچسب</th>
                  <th className="text-right py-2 font-medium">کلیک</th>
                  <th className="text-right py-2 font-medium">آخرین کلیک</th>
                </tr>
              </thead>
              <tbody>
                {linksQuery.data.items.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="py-2"><code dir="ltr">/go/{l.code}</code></td>
                    <td className="py-2">{l.channel}</td>
                    <td className="py-2 truncate max-w-[180px]">{l.label || "—"}</td>
                    <td className="py-2 tabular-nums font-bold">{faNum(l.clickCount)}</td>
                    <td className="py-2 text-muted-foreground">{l.lastClickAt ? faDateTime(l.lastClickAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">هنوز لینکی ساخته نشده است.</div>
        )}
      </div>

      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="font-black text-sm flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-primary" /> تولید پست شبکهٔ اجتماعی + انتشار در تلگرام/بله
        </h3>
        <div className="flex flex-wrap gap-2 items-center">
          <Input className="max-w-[280px]" placeholder="شناسهٔ آگهی منتشرشده" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} dir="ltr" />
          <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "share.social-post", data: { propertyId: propertyId.trim() } })}
            disabled={action.isPending || !propertyId.trim()}>
            <Sparkles className="h-4 w-4" /> تولید پست از دادهٔ واقعی آگهی
          </Button>
        </div>
        <textarea
          className="w-full rounded-xl border bg-background p-3 text-xs leading-6 min-h-28"
          placeholder="متن پست اینجا ظاهر می‌شود؛ ویرایش کنید و سپس منتشر کنید (انتشار فقط با دستور صریح شما انجام می‌شود)."
          value={postText}
          onChange={(e) => setPostText(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => action.mutate({ action: "share.publish-channel", data: { provider: "TELEGRAM", text: postText } })}
            disabled={action.isPending || !postText.trim()}>
            <Send className="h-4 w-4" /> ارسال به تلگرام
          </Button>
          <Button size="sm" onClick={() => action.mutate({ action: "share.publish-channel", data: { provider: "BALE", text: postText } })}
            disabled={action.isPending || !postText.trim()}>
            <Send className="h-4 w-4" /> ارسال به بله
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground leading-5">
          مقصد ارسال، شناسهٔ کانال تنظیم‌شده در تب «تنظیمات» است و پیام از طریق سیستم durable ربات‌ها (outbox) می‌رود؛
          اگر ربات متصل نباشد، پیام در صف می‌ماند و خطا صادقانه گزارش می‌شود. هیچ کلیک یا بازدید جعلی ساخته نمی‌شود.
        </p>
      </div>

      {d.shares && d.shares.links.length > 0 && (
        <div className="rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-3">عملکرد کمپین‌ها (کلیک واقعی /go)</h3>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
            <Kpi title="کلیک ۳۰ روز اخیر" value={num(d.shares.totalClicksInRange)} hint="تجمیع روزانه، بدون PII" />
            <Kpi title="کل کلیک لینک‌ها" value={num(d.shares.links.reduce((a, b) => a + b.clickCount, 0))} hint="از ابتدا" />
          </div>
          {d.shares.daily.length > 0 && (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={daily}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="day" tick={{ fontSize: 10 }} reversed />
                  <YAxis tick={{ fontSize: 10 }} orientation="right" allowDecimals={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="clicks" name="کلیک کمپین" stroke="#f97316" fill="#ffedd5" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
