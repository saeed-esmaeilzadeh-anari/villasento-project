# سیستم لودینگ ویلاسنتو

## اجزا (`src/components/loading`)

| جزء | کاربرد |
|---|---|
| `NavigationProgress` | جابه‌جایی بین صفحه‌ها: نوار بالا (بعد از ۱۵۰ms)، اسکلتون مقصد (۴۰۰ms)، لودر برند (۵ ثانیه) |
| `PageSkeleton` | اسکلتون تمام‌صفحه با ۶ شکل |
| `SkeletonList` | داده‌هایی که داخل صفحه دریافت می‌شوند |
| `RouteLoading` | بخش‌های SPA که کدشان هنگام نیاز دانلود می‌شود |
| `BrandLoader` | بررسی دسترسی و انتظار طولانی |
| `<Button loading>` (`ui/button`) | عملیات دکمه، بدون تغییر عرض |

خطای دریافت داده: `ErrorState` با دکمه «تلاش دوباره». لیست خالی: `EmptyState`.

## هر مسیر ← شکل اسکلتون (`route-variant.ts`)

| مسیر | شکل |
|---|---|
| `/` | home |
| `/stay`، `/search`، `/city/*`، `/region/*`، `/l/*`، `/agents/*`، `/articles`، `/favorites` | results |
| `/stay/*`، `/property/*` | detail |
| `/article/*`، `/page/*` | article |
| `/admin`، `/account`، `/host`، `/dashboard`، `/requests`، `/compare` | dashboard |
| `/new-listing`، `/marketing/*` | form |

## چرا `loading.tsx` نداریم؟

با `loading.tsx` پاسخ stream می‌شود و صفحه‌ای که `notFound()` یا redirect دارد
به‌جای 404 یا 308 کد **200** می‌دهد. `npm run test:loading` از این جلوگیری می‌کند.

## محدودیت

دکمه Back/Forward مرورگر نوار پیشرفت ندارد.
