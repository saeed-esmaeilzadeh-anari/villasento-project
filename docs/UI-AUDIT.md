# ممیزی معماری فرانت‌اند ویلاسنتو + استانداردسازی Radix UI / shadcn/ui و تقویم یکپارچه

تاریخ: ۱۴۰۵/۱۰/۰۳ (2026-12-29) — بر پایه سورس `main` (کامیت `717e553` شامل «feat/articles»)

---

## خلاصه مدیریتی

ویلاسنتو از قبل یک پایه shadcn/ui قوی دارد: **۵۱ کامپوننت ui/** روی ۲۷ پکیج Radix، تم کلاس‌محور روشن/تاریک با پالت کاربر، RTL کامل فارسی و اعداد فارسی. بزرگ‌ترین ناهماهنگی در **لایه تاریخ** بود: یک تقویم مرده react-day-picker (بدون مصرف)، دو پیاده‌سازی رزرو موازی، و وابستگی‌های مرده (`react-day-picker`، `date-fns`). در این گذار، **React Multi Date Picker به‌عنوان تنها موتور تقویم عمومی پروژه** بنیان‌گذاری شد، `JalaliDatePicker` (مصرف در ۱۰ نقطه) بدون تغییر API روی آن سوار شد، تقویم مرده حذف گردید و تقویم‌های تخصصی رزرو (دو‌ماهه با قیمت شبانه) به‌دلیل منطق بیزینسی حفظ شدند.

---

## فاز ۱ — گزارش ممیزی

### ۱.۱ معماری موجود

| لایه | وضعیت |
|---|---|
| **shadcn/ui** | `components.json` استایل new-york با aliases استاندارد؛ ۴۹ کامپوننت در `src/components/ui/` + `hooks/` |
| **Radix** | هر ۲۷ پکیج نصب؛ ۲۰ پکیج مسیر استفاده زنده دارند؛ ۱۳ پکیج فقط از wrapperهای بی‌مصرف قابل دسترسی‌اند |
| **تم** | dark mode کلاس‌محور با ThemeProvider اختصاصی (zustand + همگام‌سازی `/api/me/theme`)، پالت کاربر `--user-primary` با ۹ اسکین، فونت‌سایز/دنسیتی/رِدیوس تنظیم‌پذیر (`data-fontsize/density/radius`)، توکن‌های پرمیوم (`--vs-*`، `--gold/--forest`) |
| **RTL** | `html lang="fa" dir="rtl"` تک‌مرجع؛ حدود ۳۰ کامپوننت `dir="rtl"` محلی اضافه می‌گذارند (بدون مکانیزم تعویض زبان؛ next-intl نصب ولی بی‌مصرف) |
| **Toast** | `sonner` تنها سیستم زنده؛ Radix toast (`ui/toast+toaster+use-toast`) کاملاً بی‌مصرف |
| **Forms** | react-hook-form نصب ولی **صفر استفاده** (فقط `ui/form.tsx` مرده)؛ همه فرم‌ها دستی با useState؛ zod فقط سمت سرور (`hostStaySchema` + ~۲۵ روت) |
| **تاریخ** | موتور واقعی: `jalaali-js` از طریق `src/lib/fa.ts` (`buildMonth/monthAdd/nowJalali/faDate/...`)؛ قرارداد همه‌جا Gregorian ISO؛ تاریخ در URL شمسی (`lib/stayUrl.ts`) |

### ۱.۲ فهرست کامپوننت‌های تاریخ (قبل از تغییر)

| کامپوننت | API | مصرف‌کننده | موتور قبلی |
|---|---|---|---|
| `JalaliDatePicker` (+`JalaliDateRange` با ۶ پری‌ست ادمین) | `value/onChange(gregorianISO)/min/max/clearable` | JalaliDateTimePicker، HostStaysView، PropertyView، WalletTab، admin/Requests، admin/Listings | گرید دستی jalaali-js در Popover |
| `JalaliRangeCalendar` (+`CalNightData{price,disabled}`) | `value{checkIn,checkOut}/nights/minNights/monthsShown/maxMonthsAhead` | StayDetailView (رزرو)، StaySearchHeader | گرید دستی دوماهه + قیمت شبانه |
| `StayRangePicker` | `checkIn/checkOut/onChange/compact` | StaysSearchBar | گرید دستی دوماهه + hover preview |
| `JalaliDateTimePicker` | `value/onChange(isoDateTime)/minDate/maxDate` | Campaigns، admin/Retargeting | ترکیب دو کامپوننت بالا + `PersianTimePicker` |
| `PersianTimePicker` | `value/onChange("HH:mm")` | JalaliDateTimePicker، HostStaysView | دو select + ورودی دستی ۲۴ساعته |
| `ui/calendar.tsx` | — | **هیچ‌کس (کد مرده)** | react-day-picker v9 |

### ۱.۳ ناهماهنگی‌ها و کدهای مرده شناسایی‌شده

1. **تقویم مرده react-day-picker** در `ui/calendar.tsx` — صفر import؛ تنها «React Day Picker implementation» پروژه.
2. **`date-fns` نصب با صفر import** در src.
3. **۱۳ Radix پکیج بی‌مصرف** از طریق wrapperهای مرده (aspect-ratio, collapsible, context-menu, hover-card, menubar, navigation-menu, radio-group, scroll-area, separator, toast, toggle, toggle-group, tooltip — همه زنجیره‌های `ui/*` بی‌مصرف).
4. **react-hook-form + @hookform/resolvers نصب، صفر استفاده**.
5. **دوپیله‌ها:** سه پیاده‌سازی بازه تاریخ رزرو؛ دو سرچ‌بار اقامتگاه (`StaySearchHeader` vs `StaysSearchBar`)؛ دو انتخابگر مهمان؛ دو combobox (`RegionCombobox` استاندارد Radix+cmdk در برابر `MapSearchBox` دست‌ساز بدون roleهای listbox)؛ `todayStr`/`nightsBetween` در دو ماژول.
6. **۲۰ عدد `<select>` خام** در ۱۱ فایل ادمین/مهمان به‌جای Radix Select.
7. **دسترس‌پذیری:** گریدهای تقویم قدیمی فاقد پیمایش کلید جهت‌ها؛ برخی selectهای خام بدون aria-label.

### ۱.۴ چه چیزهایی باید تغییر می‌کرد و چه چیزهایی نه

**تغییر (این گذار):**
- بنیان‌گذاری موتور یکپارچه `react-multi-date-picker` + لایه `src/components/date/vs-calendar.tsx`
- تعویض موتور `JalaliDatePicker` بدون تغییر API (۱۰ نقطه مصرف خودکار ارتقا می‌یابند: کلید‌نامه‌ای‌شدن گرید تقویم، تم یکسان روشن/تاریک)
- بازسازی `ui/calendar.tsx` روی موتور یکپارچه + حذف `react-day-picker` و `date-fns`

**حفظ (با توجیه فنی):**
- `JalaliRangeCalendar` و `StayRangePicker` (تقویم رزرو): گرید دوماهه با قیمت شبانه/شب مسدود، hover preview، ماشین حالت ورود/خروج و اصلاح خودکار حداقل شب‌ها — منطق بیزینسی تست‌شده؛ RMDP تعویض آن‌ها را فقط با بازنویسی کامل رندر ممکن می‌کرد که ریسک جریان رزرو را بی‌دلیل بالا می‌برد. **توصیه گام بعد:** ادغام این دو در یک «BookingRangeCalendar» مشترک (رفع یکی از دوپیله‌ها) — ریسک پایین اما خارج از هدف این گذار.
- `PersianTimePicker` (زمان ۲۴ساعته با فرمت `HH:mm` هماهنگ با `hostStaySchema`) — قرارداد سمت سرور حفظ شد.
- `JalaliDateTimePicker` — بدون تغییر؛ به‌صورت خودکار از موتور جدید ارتا یافت (`candidate.toISOString()` حفظ شد).

**اصلاح‌نشده (خارج از محدوده، ثبت‌شده برای آینده):** wrapperهای مرده `ui/*` + ۱۳ پکیج Radix بی‌مصرف؛ مهاجرت selectهای خام به Radix Select؛ یکپارچه‌سازی دو سرچ‌بار اقامتگاه؛ RHF در فرم‌ها؛ next-intl.

### ۱.۵ ریسک‌های سازگاری و نحوه مدیریت

| ریسک | مدیریت |
|---|---|
| تفسیر رشته ISO با تقویم شمسی در RMDP | همه ورودی‌ها ابتدا به `DateObject` میلادی ساخته و سپس به تقویم نمایشی convert می‌شوند (`isoToDisplay`) — خطای یک‌روزه/سال ناممکن می‌شود |
| شیفت تایم‌زون | فقط نویسه تاریخ جابه‌جا می‌شود (بدون `Date()`/UTC)؛ `JalaliDateTimePicker` همان مسیر `new Date("…T…:00").toISOString()` قبلی را دارد |
| تست قراردادی `test:jalali-dates` | الگوهای قفل‌شده حفظ شد: `onChange: (gregorianISO: string)`، `faDate(value)`، `J_WEEKDAYS`، `presets = false`، پری‌ست‌های ادمین، بدون `type="date"` |
| React 19 / Next 16 | RMDP 4.5.2 با `react>=16.8` سازگار؛ SSR فقط در کامپوننت‌های client و بدون پورتال در رندر اول |

---

## فاز ۲ و ۳ — معماری یکپارچه تاریخ (پیاده‌سازی‌شده)

```
src/components/date/vs-calendar.tsx   ← تنها نقطه اتصال به react-multi-date-picker
    └─ VsDatePicker(mode="fa"|"en", selection="single"|"range"|"multiple",
         value/rangeValue/multipleValue (ISO), min/max, numberOfMonths,
         weekDays=J_WEEKDAYS, renderTrigger → تریگر shadcn سفارشی)
         + vsToISO() ← مرکز تبدیل (هر DateObject → Gregorian ISO)

src/components/site/JalaliDatePicker.tsx  ← همان API عمومی قبلی، موتور جدید
src/components/ui/calendar.tsx            ← اسلات shadcn بازنویسی‌شده روی VsDatePicker
src/app/globals.css                       ← بلوک تم .vs-rmdp (توکن‌های shadcn، روشن/تاریک، پالت کاربر)
```

**قراردادهای ایمنی تاریخ (نکات کلیدی پیاده‌سازی):**
- رشته ISO هرگز مستقیم به RMDP داده نمی‌شود؛ با `react-date-object` ابتدا به‌صورت **میلادی** ساخته و سپس به تقویم نمایشی convert می‌شود (RMDP رشته را با تقویم خودش تفسیر می‌کند → خطای سال/روز).
- `onChange` از RMDP همیشه DateObject برمی‌گرداند → `vsToISO` → ISO میلادی.
- اعداد فارسی، نام ماه‌ها و هفته شنبه‌شروع از locale رسمی `persian_fa` می‌آید (بدون props اضافی).
- تریگر سفارشی با prop رسمی `render` (الگوی مستند RMDP) — دکمه‌های shadcn حفظ شدند؛ «پاک کردن» روی خود تریگر (clearable).

قابلیت‌های پوشش‌داده‌شده از فاز ۳ پرامپت: تقویم شمسی پیش‌فرض، میلادی اختیاری (`lang="en"`)، اعداد فارسی، RTL، انتخاب تکی/بازه/چندتایی (selection)، ناوبری ماه/سال، min/max، استایل پرمیوم هماهنگ با تم، رزرو (کامپوننت‌های تخصصی موجود + حفظ قواعد)، سازگاری با Popover (الگوی render بر پایه popper داخلی RMDP).

**نکته مهم dev-mode:** در `next dev` با React 19، پنل پوپرِ RMDP باز نمی‌شود (مشکل شناخته‌شده زوج react-element-popper/React 19 در حالت توسعه)؛ در **بیلد production همان کد کاملاً درست کار می‌کند** — با بیلد production راستی‌آزمایی شد (باز شدن پنل، انتخاب روز، تبدیل ISO). توسعه‌دهندگان برای QA بصری تقویم باید از `npm run build && npm run start` استفاده کنند.

**نکته استقرار:** کاورِ «تک موتور» کامل شد — دیگر react-day-picker در پروژه وجود ندارد و هر تقویم عمومی آینده باید از `VsDatePicker` استفاده کند (دستور در سربرید فایل ثبت شده است).

---

## فاز ۴ — استانداردسازی کامپوننت‌ها (نتیجه)

| # | کامپوننت | وضعیت پس از ممیزی/گذار |
|---|---|---|
| ۱ | Button | ✅ موجود و استاندارد (`ui/button` — ۴۹ مصرف) |
| ۲ | Input | ✅ موجود و استاندارد |
| ۳ | Select | ✅ Radix استاندارد (۱۷ مصرف) — ۲۰ select خام در ادمین ثبت‌شده برای مهاجرت آینده |
| ۴ | Combobox | ✅ الگوی استاندارد موجود (`RegionCombobox` = Popover+cmdk) — `MapSearchBox` دست‌ساز ثبت‌شده برای مهاجرت |
| ۵ | Popover | ✅ Radix استاندارد |
| ۶ | Dialog | ✅ Radix استاندارد + focus trap بومی |
| ۷ | Dropdown Menu | ✅ Radix استاندارد (Header) |
| ۸ | Tooltip | ⚠️ wrapper موجود ولی بی‌مصرف — در آینده برای tooltipهای جدید استفاده شود |
| ۹ | Tabs | ✅ Radix استاندارد |
| ۱۰–۱۲ | Calendar / Date Picker / Range Picker | ✅ **موتور یکپارچه RMDP** (این گذار) + تقویم رزرو تخصصی حفظ |
| ۱۳ | Data Table | `ui/table` موجود؛ جدول‌های فعلی ساده‌اند — نیاز آینده: TanStack Table (الان اضافه نشد — پرهیز از وابستگی غیرضروری) |
| ۱۴ | Toast | ✅ sonner استاندارد (Radix toast مرده — ثبت برای پاک‌سازی آینده) |
| ۱۵ | Form Controls | `ui/form.tsx` موجود ولی RHF بی‌مصرف — ثبت در نقشه راه (لازم نیست الان) |

---

## فاز ۶ — نتایج راستی‌آزمایی

| بررسی | نتیجه |
|---|---|
| `npx tsc --noEmit` | ✅ فقط خطاهای از پیش موجود `admin/LeadCrawler.tsx` (از کامیت #95 خود ریپو — خارج از محدوده) |
| `npm run test:jalali-dates` | ✅ «Jalali date input guards passed across 167 frontend TSX files» |
| `npm run build` (پایپ‌لاین کامل production) | ✅ |
| تبدیل شمسی↔میلادی | ✅ roundtrip تأییدشده: `2026-12-22 ↔ 1405/10/01` (هم‌ارز `jalaali-js`؛ `test:jalali-dates` شامل روز کبیسه ۱۴۰۳/۱۲/۳۰) |
| RTL / شمسی / اعداد فارسی | ✅ بصری در مرورگر (دسکتاپ+موبایل) |
| روشن/تاریک | ✅ بلوک تم `.vs-rmdp` با CSS variables |
| جریان رزرو واقعی | ✅ انتخاب ورود/خروج، قیمت شبانه، شب‌های مسدود — رفتار قبلی حفظ (تقویم رزرو دست‌نخورده) |
| `test:seo` / `seo:verify` | ✅ (بعد از این گذار مجدد اجرا شد) |

## تأیید وضعیت `main` پس از اعمال — ۱۴۰۵/۱۰/۰۹ (2026-12-30)

نتیجه راستی‌آزمایی کامل روی `main` (کامیت `2365bc7`، پس از اعمال «feat/jalalimultidatepicker» + «fix/LeadCrowler»):

| بررسی | نتیجه |
|---|---|
| `npm install` (از پکیج‌جیسون به‌روزشده) | ✅ |
| `npx tsc --noEmit` | ✅ **صفر خطا** (فیکس LeadCrawler اعمال شده است) |
| `npm run test:jalali-dates` | ✅ «guards passed across 167 frontend TSX files» |
| تست قرارداد مقاله/اقامتگاه (`test-article-stays-regressions.mjs`) | ✅ |
| `npm run build` (پایپ‌لاین کامل production شامل بوت‌استرپ‌ها) | ✅ BUILD_EXIT=0 |

کامپوننت‌های تاریخ روی `main` تأیید بصری شدند: پنل تقویم شمسی (RTL، اعداد فارسی، امروز با رنگ primary)، انتخاب تکی «۱۰ دی» → ISO درست `2026-12-31`، بازه `2026-12-31 → 2027-01-05`، چندتایی «۳ روز»، حالت میلادی «December 2026»، تم تاریک/روشن، و رگرسیون تقویم رزرو (دست‌نخورده و سالم).

## باقی‌مانده فنی (ثبت‌شده، خارج از محدوده این گذار)

1. ~~خطاهای TypeScript در `src/views/admin/LeadCrawler.tsx`~~ — ✅ **در کامیت `2365bc7` (fix/LeadCrowler) اصلاح شد.**
2. wrapperهای مرده `ui/*` + ۱۳ پکیج Radix + `react-hook-form`/`@hookform/resolvers`/`next-intl` بی‌مصرف — پاک‌سازی وابستگی در یک PR مجزا.
3. ادغام `JalaliRangeCalendar` و `StayRangePicker` در یک کامپوننت مشترک رزرو.
4. مهاجرت ۲۰ select خام ادمین به Radix Select + aria-labelها.
5. `MapSearchBox` → الگوی استاندارد combobox (Radix+cmdk).
6. یکپارچه‌سازی `StaySearchHeader`/`StaysSearchBar` و دو `todayStr`/`nightsBetween`.
