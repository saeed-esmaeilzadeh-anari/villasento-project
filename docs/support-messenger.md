# سیستم پشتیبانی آنلاین ویلاسنتو (Real-Time Messenger)

پیام‌رسان داخلی و پشتیبانی آنلاین، کاملاً متصل به دیتابیس واقعی و بدون هیچ داده نمایشی.

## معماری Real-Time

- **انتخاب نهایی: Server-Sent Events (SSE) روی خودِ اپ Next.js** — مسیر `GET /api/support/stream`.
- دلیل: استقرار فعلی یک پروسه standalone پشت Caddy روی cPanel است؛ SSE روی همان پورت و همان پروکسی کار می‌کند و نیازی به سرویس/پورت جداگانه ندارد. ارسال پیام با POST ساده انجام می‌شود، پس Polling مکرر وجود ندارد.
- رویدادها: `hello` ، `message` ، `conversation` ، `typing` ، `read` ، `presence` ، `notification`
- Presence کارشناسان دو لایه است: اتصال زنده (in-process registry) + جدول `SupportAgent` (Heartbeat هر ۳۰ ثانیه + `lastSeenAt`)؛ پس از ری‌استارت سرور هم وضعیت واقعی می‌ماند.
- مسیر ارتقا به socket.io (در صورت نیاز چند-سروری): گیت‌وی NestJS موجود از مکانیزم `?XTransformPort=` استفاده می‌کند؛ فقط این فایل (`src/server/realtime.ts`) جایگزین می‌شود، سرویس‌ها دست‌نخورده می‌مانند.

## مدل‌های دیتابیس (افزودنی — بدون حذف داده)

- `SupportConversation` — گفتگوی کاربر/مهمان با پشتیبانی؛ Context آگهی/اقامتگاه/فرآیند ثبت آگهی در `contextJson` + `relatedEntityType/Id` (عنوان واقعی موجودیت در سمت سرور واکشی و تأیید می‌شود؛ هرگز پیام جعلی از طرف کاربر ارسال نمی‌شود).
- `SupportMessage` — پیام‌ها با نوع TEXT/FILE، وضعیت SENT→DELIVERED→READ، `deliveredAt/readAt`.
- `SupportAgent` — presence کارشناس (`availabilityStatus`, `lastSeenAt`).
- `Faq` — ستون `category` اضافه شد (گروه‌بندی سؤالات متداول پنجره پشتیبانی).
- جدول‌های موجود `Article`/`ArticleCategory` برای «راهنمای ویلاسنتو» و جست‌وجوی پایگاه دانش استفاده می‌شوند (بدون ساختار تکراری).

اعمال تغییرات روی هاست (طبق روال پروژه):
```bash
npm run db:push     # یا bun run db:push — فقط افزودنی است
node scripts/seed-support.mjs   # محتوای واقعی FAQ و دسته‌بندی راهنما (Idempotent)
```

## APIها

| مسیر | توضیح |
|---|---|
| `GET /api/support/bootstrap` | شناسه (کاربر/مهمان)، Badge خوانده‌نشده، کارشناسان آنلاین |
| `GET /api/support/stream` | کانال SSE (احراز هویت با کوکی نشست/کوکی مهمان) |
| `GET/POST /api/support/conversations` | لیست گفتگوها / شروع گفتگوی جدید (موضوع و دسته اختیاری) |
| `GET/POST /api/support/messages` | تاریخچه صفحه‌بندی‌شده / ارسال پیام متنی یا فایل |
| `POST /api/support/read` | ثبت مشاهده (READ واقعی) |
| `POST /api/support/typing` | رله «در حال نوشتن...» (لحظه‌ای، ذخیره نمی‌شود) |
| `GET /api/support/knowledge?q=` | جست‌وجو در مقالات منتشرشده + سؤالات متداول فعال |
| `GET /api/support/guide` | محتوای تب «راهنمای ویلاسنتو» |
| `POST /api/support/upload` | پیوست خصوصی (JPG/PNG/WebP/PDF، بررسی Magic-Byte، حداکثر ۱۰MB) |
| `GET /api/support/file/[id]` | دانلود پیوست فقط برای طرفین گفتگو |
| `GET/POST /api/support/presence` | وضعیت آنلاین کارشناسان / Heartbeat کارشناس |
| `GET/PATCH /api/support/agent/conversations` | لیست مدیر-کارشناسی با فیلتر و جست‌وجو / تخصیص و وضعیت |
| `GET /api/support/agent/stats` | داشبورد آمار واقعی |
| `GET /api/support/agent/agents` | کارشناسان قابل تخصیص + وضعیت زنده |

## کارشناسان و دسترسی (RBAC)

- نقش‌های مجاز: `ADMIN` و `SUPER_ADMIN` (دسترسی کامل) + `AGENT` (مشاور پشتیبانی).
- مشاور فقط گفتگوهای خودش و گفتگوهای بدون کارشناس را می‌بیند؛ انتقال گفتگو فقط توسط مدیر.
- در پنل مدیریت (`/#/admin/support`) بخش جدید «پشتیبانی آنلاین»؛ برای نقش AGENT فقط همین بخش از سایدبار دیده می‌شود.
- رویدادهای مدیریتی (تخصیص/وضعیت/بستن) در AuditLog ثبت می‌شوند.

## مهمان‌ها (Guest)

- سیاست فعلی سایت برای پیام ملک ورود می‌خواهد؛ برای پشتیبانی، جلسه مهمان امن (کوکی HttpOnly تصادفی ۴۸ نویسه، ۱۸۰ روز) ساخته می‌شود تا مسیر ارتباط ساده بماند.
- گفتگوی مهمان به هیچ کاربری وصل نیست و پس از ورود/ثبت‌نام، کاربر جدید گفتگوی مستقل خود را دارد.

## متغیرهای محیطی

- `SUPPORT_UPLOAD_DIR` (اختیاری) — مسیر ذخیره پیوست‌های خصوصی؛ پیش‌فرض `uploads-private/support` بیرون از درخت عمومی `/api/files`.
- متغیر جدید دیگری لازم نیست؛ `AUTH_SECRET` و `SESSION_COOKIE_NAME` طبق موجود.

## امنیت

- اعتبارسنجی همه ورودی‌ها با Zod؛ محدودیت طول پیام ۲۰۰۰ نویسه.
- Rate Limit روی ساخت گفتگو (۸/ساعت)، ارسال پیام (۴۰/دقیقه)، تایپ، آپلود.
- پیوست‌ها: Whitelist پسوند + تشخیص واقعی MIME با Magic-Byte + ذخیره بیرون از دسترسی عمومی + دانلود فقط با عضویت در گفتگو.
- جلوگیری از فاش شدن شماره/اطلاعات خصوصی: Context فقط شامل عنوان/لینک عمومی آگهی است.
- پیام‌ها به‌صورت متن رندر می‌شوند (بدون HTML) → XSS از مسیر پیام ممکن نیست.

## نکته برای Caddy/پروکسی

هدرهای `X-Accel-Buffering: no` و `Cache-Control: no-cache, no-transform` در پاسخ stream تنظیم شده تا Caddy/Nginx بدون بافر رد کند. در صورت بازنویسی پروکسی، فقط این هدرها حفظ شود.
