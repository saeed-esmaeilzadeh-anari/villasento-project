# Telegram + Bale — گزارش یکپارچگی (بازاستفاده کامل از ربات‌های موجود)

## ۱. قاعده: دوباره‌سازی ممنوع

زیرساخت ربات در شاخه main از قبل کامل و در production بود؛ این پروژه **فقط از آن استفاده کرد**:
- `src/server/bots/adapters/{telegram,bale,base}.ts` — آداپتورهای Bot API (تلگرام: api.telegram.org با secret_token؛ بله: tapi.bale.ai بدون secret_token + fallback plain-text + ble.ir deep-link)
- `BotProviderConfig` — توکن رمزشده AES-256-GCM + وضعیت/سلامت + webhook secret
- `BotOutbox` — صف ارسال با dedupe (UNIQUE provider+dedupeKey) + retry نمایی (۳۰s تا ۳۰m) + SKIPPED/FAILED
- `BotInboundUpdate` — dedupe وبهوک با (provider, updateId) UNIQUE
- وبهوک‌های موجود: `/api/bots/webhook/{telegram,bale}/[secret]`

## ۲. چیزهای جدید (additive)

| قابلیت | پیاده‌سازی |
|---|---|
| اتصال حساب کاربر به ربات | کد یک‌بارمصرف در `RetargetingLinkCode` از صفحه حساب کاربر → کاربر `/start CODE` می‌فرستد → bind + فعال‌سازی صریح اشتراک همان پیام‌رسان |
| لغو اشتراک | `/stop` در چت، یا DELETE از صفحه حساب — تلگرام و بله کاملاً مستقل |
| گیت ارسال | `enqueueMessengerNotification`: provider enabled → retargeting setting → consent + pref → user not blocked → ACTIVE binding |
| ارسال کاربر-محور | ردیف مستقیم در BotOutbox با chatId کاربر (چرخه retry/dedupe موجود) |
| لینک ردیابی کمپین | `?utm_source=telegram|bale&utm_medium=retargeting&utm_campaign=cmp…&ntf_click=1` → انتساب notification_clicked/campaign_return_visit |
| ۶ سناریو الزامی | new_listing_in_region، price_drop، saved_search_match، incomplete_submission، listing_update، recommendation — همه از notifyUser با channels=["TELEGRAM"/"BALE"] |

تغییر در فایل‌های موجود (حداقلی و additive):
- `src/server/bots/inbound.ts`: اولویت کد USER در /start + هندل /stop (رفتار ادمین دست‌نخورده)
- `prisma/schema.prisma` + bootstrap: جدول جدید RetargetingLinkCode (بدون تغییر مدل‌های قبلی)

## ۳. متغیرها و تنظیمات

- `BOT_TOKEN_ENCRYPTION_KEY` (موجود، الزامی برای ذخیره توکن)
- توکن‌ها: پنل → «ارتباطات و ربات‌ها» → ذخیره/تأیید/ثبت وبهوک (روال موجود)
- `retargeting.telegramEnabled` / `retargeting.baleEnabled` — پنل بازاریابی هوشمند، مستقل از هم
- `BOT_WEBHOOK_BASE_URL` / `NEXT_PUBLIC_SITE_URL` — برای وبهوک (روال موجود)

## ۴. قابلیت‌های تأییدشده vs ادعای نشده

| قابلیت بله | وضعیت |
|---|---|
| sendMessage با parse_mode HTML | ✅ در production بود (+ fallback plain-text) |
| setWebhook بدون secret_token | ✅ (محدودیت واقعی بله — با secret path جبران شده) |
| getMe / getWebhookInfo / deleteWebhook | ✅ موجود |
| قابلیت‌های API بله خارج از این فهرست | ❌ فرض/استفاده نشده — طبق الزام «ادعای بدون تست ممنوع» |

## ۵. تست تحویل واقعی

**در sandbox انجام نشد** — توکن ربات واقعی و سرور HTTPS عمومی لازم است. دسته «② نیاز به اعتبارنامه/تنظیم پنل».
مرحله تأیید پس از تنظیم: «پیام آزمایشی» پنل ربات‌ها + ارسال یک کمپین آزمایشی به حساب مدیر + ردیف SENT در تاریخچه.
