// ──────────────────────────── google connection ────────────────────────────

function GoogleTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [siteUrl, setSiteUrl] = useState(d.connection.siteUrl ?? "");

  const conn = d.connection;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="font-black text-sm flex items-center gap-2">
          <Globe className="h-4 w-4 text-primary" /> اتصال Google (Search Console + Analytics)
        </h3>
        <div className="grid md:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <div>وضعیت: <b className={conn.connected ? "text-emerald-600" : "text-muted-foreground"}>{conn.connected ? "متصل" : "متصل نیست"}</b></div>
            <div>اعتبارنامهٔ محیطی (.env): {conn.envConfigured ? "تنظیم شده" : "تنظیم نشده"}</div>
            <div>اعتبارنامهٔ پنل (رمزنگاری‌شده): {conn.dashboardConfigured ? "ذخیره شده" : "ذخیره نشده"}</div>
            <div>کلید رمزنگاری سرور: {conn.encryptionReady ? "آماده" : "تنظیم نشده — ذخیرهٔ رمز ممکن نیست"}</div>
            {conn.clientIdMasked && <div>شناسهٔ کلاینت: <code className="text-[10px]">{conn.clientIdMasked}</code></div>}
            {conn.siteUrl && <div>ملک Search Console: <code className="text-[10px]">{conn.siteUrl}</code></div>}
            {conn.analyticsPropertyId && <div>ملک GA4: {conn.analyticsPropertyName ?? ""} ({faNum(conn.analyticsPropertyId)})</div>}
            {conn.lastSyncError && <div className="text-red-600">آخرین خطای همگام‌سازی: {conn.lastSyncError}</div>}
          </div>
          <div className="space-y-2">
            {conn.connected ? (
              <>
                <Button size="sm" onClick={() => action.mutate({ action: "sync-now" })} disabled={action.isPending}>
                  <RefreshCw className="h-4 w-4" /> همگام‌سازی اکنون
                </Button>
                <Button size="sm" variant="destructive" onClick={() => { if (confirm("اتصال گوگل قطع شود؟")) action.mutate({ action: "google.disconnect" }); }}>
                  قطع اتصال
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => action.mutate({ action: "google.start-connect" })}
                disabled={action.isPending || (!conn.envConfigured && !conn.dashboardConfigured)}>
                <PlayCircle className="h-4 w-4" /> ورود با گوگل
              </Button>
            )}
            {!conn.envConfigured && !conn.dashboardConfigured && (
              <p className="text-[11px] text-muted-foreground leading-5">
                برای شروع، Client ID و Client Secret نوع «Web application» را از Google Cloud Console بسازید و
                «{typeof window !== "undefined" ? `${window.location.origin}/api/growth/google/callback` : "/api/growth/google/callback"}»
                را به عنوان Redirect URI ثبت کنید، سپس مقادیر را در همین صفحه ذخیره کنید.
                توکن‌ها فقط روی سرور و رمزنگاری‌شده ذخیره می‌شوند.
              </p>
            )}
          </div>
        </div>
        {action.isSuccess && (action.data as { authorizeUrl?: string })?.authorizeUrl && (
          <a href={(action.data as { authorizeUrl?: string }).authorizeUrl}
            className="inline-flex items-center gap-2 rounded-xl bg-primary text-primary-foreground px-4 py-2 text-xs font-bold">
            ادامهٔ ورود در Google <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {!conn.envConfigured && (
        <div className="rounded-2xl border bg-card p-4 space-y-3">
          <h3 className="font-black text-sm">ذخیرهٔ اعتبارنامهٔ OAuth در پنل (رمزنگاری AES-256-GCM)</h3>
          <div className="grid md:grid-cols-2 gap-3">
            <Input placeholder="Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} dir="ltr" />
            <Input placeholder="Client Secret" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} dir="ltr" />
          </div>
          <Button size="sm" onClick={() => action.mutate({ action: "google.save-credentials", data: { clientId, clientSecret } })}
            disabled={action.isPending || !clientId.trim() || !clientSecret.trim()}>
            ذخیرهٔ امن
          </Button>
        </div>
      )}

      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="font-black text-sm">انتخاب ملک Search Console (در صورت تشخیص خودکار ناموفق)</h3>
        <div className="flex gap-2 flex-wrap">
          <Input className="max-w-md" placeholder="sc-domain:vilasento.ir یا https://www.vilasento.ir/" value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} dir="ltr" />
          <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "google.select-site", data: { siteUrl } })}
            disabled={action.isPending || !siteUrl.trim()}>
            ذخیرهٔ ملک
          </Button>
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-black text-sm">ملک Google Analytics 4</h3>
          <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "google.list-ga4-properties" })} disabled={action.isPending}>
            فهرست املاک قابل دسترس
          </Button>
        </div>
        {action.isSuccess && Array.isArray((action.data as { accounts?: unknown }).accounts) && (
          <Ga4Picker
            accounts={(action.data as { accounts: { accountId: string; displayName: string; propertySummaries: { propertyId: string; displayName: string }[] }[] }).accounts}
            onPick={(pid, name) => action.mutate({ action: "google.select-ga4-property", data: { propertyId: pid, propertyName: name } })}
          />
        )}
        <p className="text-[11px] text-muted-foreground leading-5">
          برای نمایش آمار GA4، مجوز «analytics.readonly» هنگام ورود گوگل باید پذیرفته شود و یک ملک انتخاب گردد.
          تا آن زمان بخش GA4 صادقانه «در دسترس نیست» نشان داده می‌شود و هیچ عددی ساخته نمی‌شود.
        </p>
      </div>

      {d.latestSync && (
        <div className="rounded-2xl border bg-card p-4 space-y-2">
          <h3 className="font-black text-sm flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-primary" /> آخرین همگام‌سازی موفق — {faDateTime(d.latestSync.startedAt)}
          </h3>
          <pre className="text-[10px] bg-muted rounded-xl p-3 overflow-x-auto whitespace-pre-wrap" dir="ltr">
            {JSON.stringify(d.latestSync.stats, null, 1)}
          </pre>
        </div>
      )}
    </div>
  );
}

function Ga4Picker({ accounts, onPick }: {
  accounts: { accountId: string; displayName: string; propertySummaries: { propertyId: string; displayName: string }[] }[];
  onPick: (propertyId: string, name: string) => void;
}) {
  const rows = accounts.flatMap((a) => a.propertySummaries.map((p) => ({ ...p, account: a.displayName })));
  if (!rows.length) return <div className="text-xs text-muted-foreground">ملکی برای این حساب گوگل یافت نشد.</div>;
  return (
    <div className="grid md:grid-cols-2 gap-2">
      {rows.map((p) => (
        <button key={p.propertyId} onClick={() => onPick(p.propertyId, p.displayName)}
          className="rounded-xl border px-3 py-2 text-xs text-right hover:bg-muted flex items-center justify-between gap-2">
          <span className="truncate">{p.displayName} <span className="text-muted-foreground">— حساب {p.account}</span></span>
          <code className="text-[10px] shrink-0">{faNum(p.propertyId)}</code>
        </button>
      ))}
    </div>
  );
}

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
