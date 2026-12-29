/**
 * VillaSento — Admin UX Reliability & Consistency guards
 *
 * حفاظت‌های ساختاری برای تغییرات Reliability پنل مدیریت:
 *  - خطای API هرگز به Empty State یا صفر جعلی تبدیل نمی‌شود
 *  - Mutation فعال، دکمه را از اجرای دوباره می‌بندد (بدون setTimeout)
 *  - Boolean Setting با Switch استاندارد وفرمِ مقدار رشته‌ای حفظ می‌شود
 *  - Dirty State تنظیمات با مرجع سرور سالم است (baseRef)
 *  - Role-aware بودن تأیید ارسال کمپین (isSuper → CampaignsSection)
 *  - بازپرداخت/حذف/لغو با Dialog/AlertDialog استاندارد؛ بدون window.confirm/prompt
 *  - رمز موقت فقط در Dialog نمایش داده می‌شود و پس از بستن از state پاک می‌شود
 *
 * الگوی تست با قرارداد تست‌های موجود ریپو هماهنگ است (source guards).
 * تست‌های رفتاری E2E در این ریپو وجود ندارد و طبق محدودیت پرامپت dependency جدید اضافه نشده است.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

let passed = 0;
let failed = 0;
const failures = [];
function check(name, condition) {
  if (condition) { passed++; console.log("✓ " + name); }
  else { failed++; failures.push(name); console.log("✗ " + name); }
}

// ── Phase A — Dashboard ──
const adminView = read("src/views/AdminView.tsx");

check("A: داشبورد سه کوئری مستقل دارد (overview/charts/recents)", ["admin-overview", "admin-charts", "admin-recents"].every((k) => adminView.includes(`"${k}"`)));
check("A: خطای KPI با کارت خطا + تلاش مجدد مدیریت می‌شود (بدون صفر جعلی)", adminView.includes("overview.isError") && adminView.includes("تلاش مجدد"));
check("A: نمودارها در خطا وضعیت مستقل دارند", (adminView.match(/charts\.isError/g) || []).length >= 2);
check("A: خالی بودن داده موفق نمودار، جدا از خطا نمایش داده می‌شود", adminView.includes("هنوز داده‌ای برای نمودار ثبت نشده است"));
check("A: Actionهای لاگ برچسب فارسی امن دارند (بدون حذف Action ناشناخته)", adminView.includes("LISTING_ADMIN_DELETE") && adminView.includes("auditActionLabel") && adminView.includes("AUDIT_ACTION_LABELS[action] ?? action"));
check("A: Loading داشبورد Skeleton است و صفحه را خالی نمی‌کند", adminView.includes("overview.isLoading") && adminView.includes("Skeleton"));
check("A: الگوهای قفل‌شده داشبورد حفظ شده (renderActive/NAV_GROUPS/نقش‌ها)", ["renderActive === \"dashboard\"", "NAV_GROUPS", "[\"ADMIN\", \"SUPER_ADMIN\"]"].every((p) => adminView.includes(p)));

// ── Phase B — Listings ──
const listings = read("src/views/admin/Listings.tsx");

check("B: خطای API جدا از Empty State است", listings.includes("query.isError") && listings.includes("دریافت فهرست آگهی‌ها ناموفق بود") && listings.includes("آگهی‌ای با این فیلترها یافت نشد"));
check("B: تعداد نتایج فقط در موفقیت نمایش داده می‌شود", listings.includes("query.isSuccess && data"));
check("B: جستجو با Debounce انجام می‌شود (بدون درخواست per-keystroke)", listings.includes("useDebouncedValue") && listings.includes("debouncedQ") && listings.includes("400"));
check("B: Query Key از مقدار Debounce استفاده می‌کند", /queryKey:\s*\["admin-listings",\s*status,\s*tt,\s*debouncedQ/.test(listings));
check("B: حذف آگهی با AlertDialog استاندارد است (بدون window.confirm)", listings.includes("AlertDialogContent") && listings.includes("حذف قطعی آگهی") && !listings.includes("window.confirm"));
check("B: اطلاعات آگهی پیش از حذف نمایش داده می‌شود", listings.includes("deleteTarget?.title") && listings.includes("deleteTarget?.code"));
check("B: عملیات ردیف، فقط ردیف مرتبط را غیرفعال می‌کند", listings.includes("act.variables?.id === id") || listings.includes("act.variables?.id === l.id"));
check("B: aria-label دکمه ویژه بر اساس وضعیت تغییر می‌کند", listings.includes("لغو ویژه بودن آگهی") && listings.includes("ویژه‌کردن آگهی"));
check("B: عملیات ثانویه در DropdownMenu است", listings.includes("DropdownMenuContent") && listings.includes("جزئیات آگهی"));

// ── Phase C — Users & Agents ──
const users = read("src/views/admin/Users.tsx");
const agents = read("src/views/admin/Agents.tsx");

check("C1: خطای جدول کاربران جدا از Empty است", users.includes("query.isError") && users.includes("دریافت فهرست کاربران ناموفق بود") && users.includes("کاربری یافت نشد"));
check("C1: خطای جزئیات کاربر از نبود اطلاعات تفکیک شده", users.includes("detailError") && users.includes("دریافت جزئیات کاربر ناموفق بود") && users.includes("detailLoading"));
check("C2: بازنشانی رمز بدون window.confirm/prompt است", users.includes("setResetTarget") && !users.includes("window.confirm(") && !users.includes("window.prompt("));
check("C2: رمز موقت در Dialog نمایش داده می‌شود و کپی دارد", users.includes("tempPassword") && users.includes("navigator.clipboard.writeText") && users.includes("رمز موقت ساخته شد"));
check("C2: رمز موقت پس از بستن Dialog از state پاک می‌شود", /onOpenChange=\{\(open\) => \{ if \(!open\) \{ setTempPassword\(null\)/.test(users));
check("C2: هشدار موقت‌بودن و الزام تغییر رمز نمایش داده می‌شود", users.includes("موقت") && users.includes("ورود بعدی") && users.includes("LocalStorage"));
check("C2: درخواست Reset با دوبار کلیک ممکن نیست", users.includes("resetPwMutation.isPending"));
check("C3: خطای فهرست مشاوران با Retry مدیریت می‌شود", agents.includes("query.isError") && agents.includes("دریافت فهرست مشاوران ناموفق بود") && agents.includes("query.refetch"));
check("C3: خطای اعتبارسنجی/سرور فرم مشاور داخل Dialog نمایش داده می‌شود", agents.includes("serverError") && agents.includes("ذخیره ناموفق بود"));
check("C3: Submit تکراری فرم مشاور بسته است", agents.includes("busy || !fullName.trim() || !phone.trim()") && agents.includes("در حال ذخیره…"));

// ── Phase D — Settings ──
const settings = read("src/views/admin/Settings.tsx");

check("D1: تنظیمات Boolean با Switch استاندارد رندر می‌شوند", settings.includes('type: "bool"') && settings.includes("<Switch"));
check("D1: مقدار نهایی Boolean با قالب رشته‌ای فعلی ارسال می‌شود", /checked=\{current\[k\.key\] === "true"\}/.test(settings) && /checked \? "true" : "false"/.test(settings));
check("D1: فیلد نمایشی email.smtpConfigured به‌عنوان کنترل حذف شده (در سرور قابل ذخیره نبود)", !settings.includes('{ key: "email.smtpConfigured"'));
check("D2: آزادسازی دکمه ذخیره از save.isPending است (بدون setTimeout)", settings.includes("save.isPending") && !settings.includes("setTimeout(() => setBusy(false)") && !settings.includes("const [busy"));
check("D2: Submit تکراری ذخیره تنظیمات ممکن نیست", /disabled=\{save\.isPending \|\| Object\.keys\(dirty\)\.length === 0\}/.test(settings));
check("D2: خطای ذخیره تنظیمات نمایش داده می‌شود", settings.includes("ذخیره ناموفق بود"));
check("D3: Dirty State با مرجع سرور سالم است (baseRef + ادغام کلیدهای دست‌نخورده)", settings.includes("baseRef") && settings.includes("untouched"));
check("D3: پس از تغییر داده سرور، فرم بدون از بین رفتن تغییرات کاربر به‌روز می‌شود", settings.includes("setValues((current) =>"));
check("D3: خطای بارگذاری تنظیمات Retry دارد", settings.includes("دریافت تنظیمات سامانه ناموفق بود") && settings.includes("query.refetch"));
check("D4: درگاه پرداخت — فعال‌سازی Production با AlertDialog استاندارد است", settings.includes("فعال‌سازی محیط واقعی") && !settings.includes("window.confirm("));
check("D4: قراردادهای قفل‌شده درگاه حفظ شده", ["مدیریت درگاه پرداخت زرین‌پال", "Sandbox · آزمایشی", "Production · واقعی"].every((p) => settings.includes(p)));
check("D4: کلیدهای محرمانه مجدداً از سرور خوانده/نمایش داده نمی‌شوند", settings.includes("مقدار ذخیره‌شده مخفی است"));

// ── Phase E — Finance ──
const finance = read("src/views/admin/Finance.tsx");

check("E: خطای گزارش مالی با Retry مستقل است", finance.includes("query.isError") && finance.includes("دریافت گزارش مالی ناموفق بود") && finance.includes("هیچ عددی نمایش داده نمی‌شود"));
check("E1: تغییر وضعیت کیف پول با Dialog استاندارد است (بدون window.prompt)", finance.includes("walletStatusTarget") && finance.includes("تأیید تعلیق") && !finance.includes("window.prompt("));
check("E1: دلیل تغییر وضعیت کیف پول اجباری و حداقل ۵ نویسه است", /walletStatusReason\.trim\(\)\.length < 5/.test(finance) && finance.includes("maxLength={500}"));
check("E2: بازپرداخت با Dialog استاندارد پروژه است (بدون div سفارشی)", finance.includes("<DialogContent") && !finance.includes('role="dialog" aria-modal="true"'));
check("E2: اعتبارسنجی مبلغ و دلیل بازپرداخت حفظ شده", finance.includes("Number(refundAmount) > refundPayment.amount - refundPayment.refundedAmount") && finance.includes("refundReason.trim().length < 5"));
check("E2: مبلغ قابل بازپرداخت نمایش داده می‌شود", finance.includes("حداکثر مبلغ قابل بازپرداخت"));
check("E2: Submit تکراری بازپرداخت ممکن نیست", finance.includes("refund.isPending"));
check("E3: اصلاح موجودی مرحله تأیید دارد", finance.includes("confirmAdjust") && finance.includes("تأیید اصلاح موجودی کیف پول"));
check("E3: تأیید شامل نام/موبایل/موجودی واقعی کاربر است (بدون داده فرضی)", finance.includes("selectedWallet") && finance.includes("موجودی فعلی"));

// ── Phase F — Marketing role-aware UX ──
const shell = read("src/views/marketing/MarketingShell.tsx");
const campaigns = read("src/views/marketing/sections/Campaigns.tsx");

check("F: isSuper از Shell به CampaignsSection منتقل شده", shell.includes("<CampaignsSection isSuper={isSuper} />"));
check("F: نقش ADMIN دکمه تأیید ارسال را فعال نمی‌بیند", campaigns.includes("isSuper ? (") && campaigns.includes("تأیید ارسال فقط توسط مدیر ارشد"));
check("F: SUPER_ADMIN همان عملیات مجاز را دارد", campaigns.includes("campaign.approve"));
check("F: لغو کمپین با AlertDialog استاندارد است (بدون confirm)", campaigns.includes("لغو کمپین") && campaigns.includes("AlertDialogContent") && !campaigns.includes("window.confirm(") && !campaigns.includes('confirm("'));
check("F: عملیات ثانویه کمپین در DropdownMenu است", campaigns.includes("پیش‌نمایش گیرندگان") && campaigns.includes("گزارش ارسال") && campaigns.includes("DropdownMenuContent"));
check("F: برچسب گمراه‌کننده «ارسال داخلی» تکراری حذف شده و شاخص جعل نمی‌شود", !campaigns.includes("ارسال داخلی (شامل DEMO):") && campaigns.includes("ارسال ثبت‌شده در صف (شامل DEMO)"));
check("F: خطای کمپین‌ها جدا از Empty است", campaigns.includes("query.isError") && campaigns.includes("دریافت کمپین‌ها ناموفق بود"));
check("F: قرارداد قفل‌شده Shell حفظ شده (fetchMe)", shell.includes("fetchMe()"));

// ── منع window.confirm/prompt در کل فایل‌های هدف این PR ──
for (const file of [
  "src/views/AdminView.tsx", "src/views/admin/Listings.tsx", "src/views/admin/Users.tsx",
  "src/views/admin/Agents.tsx", "src/views/admin/Settings.tsx", "src/views/admin/Finance.tsx",
  "src/views/marketing/MarketingShell.tsx", "src/views/marketing/sections/Campaigns.tsx",
]) {
  const src = read(file);
  check(`X: ${file} بدون window.confirm/prompt`, !src.includes("window.confirm(") && !src.includes("window.prompt("));
}

console.log(`\nAdmin UX reliability guards: ${passed} passed, ${failed} failed.`);
if (failed) {
  for (const f of failures) console.log("  ✗ FAILED: " + f);
  process.exit(1);
}
