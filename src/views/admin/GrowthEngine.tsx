// ──────────────────────────── indexing ────────────────────────────

function IndexingTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const [inspectUrl, setInspectUrl] = useState("");
  const [inspection, setInspection] = useState<Record<string, unknown> | null>(null);
  const [checkResult, setCheckResult] = useState<Record<string, unknown> | null>(null);

  const runCheck = async () => {
    try {
      const res = await api.post<Record<string, unknown>>("/api/admin/growth", { action: "indexing.check" });
      setCheckResult(res);
      toast.success("بررسی ایندکس انجام شد");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const runInspect = async () => {
    try {
      const res = await api.post<Record<string, unknown>>("/api/admin/growth", { action: "indexing.inspect-url", url: inspectUrl.trim() });
      setInspection(res);
      toast.success("بازرسی انجام شد");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-amber-50 border-amber-200 p-4 text-xs text-amber-800 leading-6">
        {d.guidance.urlInspection}
      </div>

      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-black text-sm flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" /> بررسی سلامت ایندکس (sitemap / robots / صفحات کلیدی)
          </h3>
          <Button size="sm" onClick={runCheck} disabled={action.isPending}>
            <RefreshCw className="h-4 w-4" /> اجرای بررسی
          </Button>
        </div>
        {checkResult && (
          <div className="grid md:grid-cols-3 gap-3 text-xs">
            <Kpi title="وضعیت sitemap.xml" value={checkResult.sitemap && (checkResult.sitemap as { ok: boolean }).ok ? "سالم" : "نیازمند بررسی"} hint={`${num((checkResult.sitemap as { urlCount?: number })?.urlCount ?? 0)} نشانی`} />
            <Kpi title="وضعیت robots.txt" value={checkResult.robots && (checkResult.robots as { ok: boolean }).ok ? "سالم" : "نیازمند بررسی"} hint="" />
            <Kpi title="صفحات بررسی‌شده" value={num((checkResult.crawled as number) ?? 0)} hint={`ناموفق: ${num((checkResult.failed as number) ?? 0)}`} />
            {Array.isArray(checkResult.issues) && (checkResult.issues as { url: string; kind: string; severity: string; detail: string }[]).length > 0 && (
              <div className="md:col-span-3 space-y-1.5">
                {(checkResult.issues as { url: string; kind: string; severity: string; detail: string }[]).slice(0, 8).map((issue, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2">
                    <span className="truncate" dir="ltr">{issue.url}</span>
                    <span className={"shrink-0 rounded-full px-2 py-0.5 text-[10px] " + (issue.severity === "HIGH" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700")}>
                      {issue.detail}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {Array.isArray(checkResult.inspectionChecklist) && (checkResult.inspectionChecklist as { url: string; reason: string }[]).length > 0 && (
              <div className="md:col-span-3">
                <div className="font-bold mb-1.5">چک‌لیست اولویت‌دار بازرسی URL</div>
                <div className="space-y-1.5">
                  {(checkResult.inspectionChecklist as { url: string; reason: string }[]).map((item, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]">
                      <span className="truncate" dir="ltr">{item.url}</span>
                      <span className="text-muted-foreground shrink-0">{item.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {d.indexing.recentRuns.length > 0 && !checkResult && (
          <div className="text-[11px] text-muted-foreground">
            آخرین بررسی ثبت‌شده: {faDateTime(d.indexing.recentRuns[0].startedAt)} — وضعیت {d.indexing.recentRuns[0].status}
          </div>
        )}
      </div>

      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-black text-sm flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" /> Sitemapهای Search Console
          </h3>
          <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "indexing.submit-sitemap" })} disabled={action.isPending}>
            ارسال / به‌روزرسانی sitemap.xml
          </Button>
        </div>
        {d.sitemapStatus.connected ? (
          d.sitemapStatus.sitemaps.length ? (
            <div className="space-y-1.5">
              {d.sitemapStatus.sitemaps.map((s) => (
                <div key={s.path} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs" dir="ltr">
                  <span className="truncate">{s.path}</span>
                  <span className={"shrink-0 rounded-full px-2 py-0.5 text-[10px] " + (s.hasErrors ? "bg-red-100 text-red-700" : s.isPending ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700")}>
                    {s.hasErrors ? "خطا دارد" : s.isPending ? "در حال پردازش" : "سالم"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">هیچ sitemapی برای این ملک ثبت نشده است.</div>
          )
        ) : (
          <div className="text-xs text-muted-foreground">برای مشاهدهٔ وضعیت sitemap در Search Console، ابتدا اتصال گوگل را کامل کنید.</div>
        )}
      </div>

      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="font-black text-sm flex items-center gap-2">
          <Compass className="h-4 w-4 text-primary" /> بازرسی URL (فقط خواندن، از API رسمی)
        </h3>
        <div className="flex flex-wrap gap-2">
          <Input className="max-w-md" placeholder="/property/… یا نشانی کامل" value={inspectUrl} onChange={(e) => setInspectUrl(e.target.value)} dir="ltr" />
          <Button size="sm" onClick={runInspect} disabled={action.isPending || !inspectUrl.trim()}>بازرسی</Button>
        </div>
        {inspection && (
          <div className="rounded-xl bg-muted p-3 text-xs space-y-1.5 leading-6" dir="ltr">
            <div>verdict: <b>{String(inspection.verdict ?? "—")}</b></div>
            <div>coverageState: {String(inspection.coverageState ?? "—")}</div>
            <div>robotsTxtState: {String(inspection.robotsTxtState ?? "—")}</div>
            <div>userCanonical: {String(inspection.userCanonical ?? "—")}</div>
            <div>googleCanonical: {String(inspection.googleCanonical ?? "—")}</div>
            <div>lastCrawlTime: {String(inspection.lastCrawlTime ?? "—")}</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────── settings ────────────────────────────

function SettingsTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const [enabled, setEnabled] = useState(d.engine.enabled);
  const [syncWindow, setSyncWindow] = useState(d.engine.syncWindowTehran);
  const [weeklyWindow, setWeeklyWindow] = useState(d.engine.weeklyReportWindowTehran);
  const [weeklyDay, setWeeklyDay] = useState(String(d.engine.weeklyReportTehranWeekday));
  const [telegramChatId, setTelegramChatId] = useState("");
  const [baleChatId, setBaleChatId] = useState("");

  const save = () =>
    action.mutate({
      action: "settings.update",
      data: {
        values: {
          "growthEngine.enabled": enabled ? "true" : "false",
          "growthEngine.syncWindowTehran": syncWindow,
          "growthEngine.weeklyReportWindowTehran": weeklyWindow,
          "growthEngine.weeklyReportTehranWeekday": weeklyDay,
          ...(telegramChatId.trim() ? { "growthEngine.publish.telegramChatId": telegramChatId.trim() } : {}),
          ...(baleChatId.trim() ? { "growthEngine.publish.baleChatId": baleChatId.trim() } : {}),
        },
      },
    });

  const weekdays = [
    { value: "0", label: "یکشنبه" }, { value: "1", label: "دوشنبه" }, { value: "2", label: "سه‌شنبه" },
    { value: "3", label: "چهارشنبه" }, { value: "4", label: "پنجشنبه" }, { value: "5", label: "پنجشنبه (پیش‌فرض)" },
    { value: "6", label: "جمعه" },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 space-y-4">
        <h3 className="font-black text-sm flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" /> تنظیمات موتور رشد
        </h3>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="rounded" />
          موتور رشد فعال باشد (همگام‌سازی و گزارش‌های خودکار)
        </label>
        <div className="grid md:grid-cols-3 gap-3">
          <label className="text-xs space-y-1">
            <span className="text-muted-foreground">پنجرهٔ همگام‌سازی روزانه (به وقت تهران)</span>
            <Input value={syncWindow} onChange={(e) => setSyncWindow(e.target.value)} placeholder="04:05" dir="ltr" />
          </label>
          <label className="text-xs space-y-1">
            <span className="text-muted-foreground">پنجرهٔ گزارش هفتگی</span>
            <Input value={weeklyWindow} onChange={(e) => setWeeklyWindow(e.target.value)} placeholder="04:35" dir="ltr" />
          </label>
          <label className="text-xs space-y-1">
            <span className="text-muted-foreground">روز گزارش هفتگی</span>
            <select className="w-full rounded-xl border bg-background px-3 py-2 text-xs" value={weeklyDay} onChange={(e) => setWeeklyDay(e.target.value)}>
              {weekdays.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
            </select>
          </label>
        </div>
        <div className="grid md:grid-cols-2 gap-3">
          <label className="text-xs space-y-1">
            <span className="text-muted-foreground">شناسهٔ کانال تلگرام (اختیاری) {d.engine.publishTelegramChatIdMasked && `— فعلی: ${d.engine.publishTelegramChatIdMasked}`}</span>
            <Input value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} placeholder="مثلاً @vilasento_channel یا -100…" dir="ltr" />
          </label>
          <label className="text-xs space-y-1">
            <span className="text-muted-foreground">شناسهٔ کانال بله (اختیاری) {d.engine.publishBaleChatIdMasked && `— فعلی: ${d.engine.publishBaleChatIdMasked}`}</span>
            <Input value={baleChatId} onChange={(e) => setBaleChatId(e.target.value)} placeholder="شناسهٔ عددی کانال" dir="ltr" />
          </label>
        </div>
        <Button size="sm" onClick={save} disabled={action.isPending}>ذخیرهٔ تنظیمات</Button>
        <p className="text-[11px] text-muted-foreground leading-5">
          زمان‌بند داخلی، همین تنظیمات را می‌خواند؛ نیازی به Cron هاست یا کلید محرمانه نیست. تغییر پنجره‌ها روی اجرای بعدی اعمال می‌شود.
        </p>
      </div>

      <div className="rounded-2xl border bg-card p-4 text-xs text-muted-foreground leading-6 space-y-1.5">
        <div className="font-black text-foreground text-sm flex items-center gap-2">
          <ImageIcon className="h-4 w-4 text-primary" /> حریم خصوصی و صداقت داده
        </div>
        <div>— رویدادهای جست‌وجو و فرم‌ها فقط به‌صورت تجمیعی روزانه ذخیره می‌شوند؛ IP، شناسهٔ کاربر یا اطلاعات شخصی ذخیره نمی‌شود.</div>
        <div>— آمار GA4 فقط پس از اتصال OAuth با مجوز analytics.readonly و انتخاب ملک نمایش داده می‌شود.</div>
        <div>— هیچ آمار جست‌وجو، رتبه یا بازدیدی تخمین زده نمی‌شود؛ داده‌های در دسترس نیست با برچسب «در دسترس نیست» نمایش داده می‌شوند.</div>
        <div>— متادیتای گوگل (Refresh Token و Client Secret) با AES-256-GCM روی سرور رمزنگاری و هرگز به مرورگر فرستاده نمی‌شود.</div>
      </div>
    </div>
  );
}
