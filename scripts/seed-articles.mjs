/**
 * Seed محتوای بلاگ ویلاسنتو — ۷ دسته، ۲۰ مقاله مشهد‌محور، تگ‌های داغ،
 * سوالات متداول بلاگ و مناطق گردشگری واقعی خراسان رضوی.
 *
 * اجرا:  npm run db:seed:articles   (یا: node scripts/seed-articles.mjs)
 *
 * ویژگی‌ها:
 *  - کاملاً additive: رکوردهای موجود (مقاله‌های قدیمی، شهرها، کاربران) دست نمی‌خورند.
 *  - idempotent: اجرای مجدد، مقاله‌ها/تگ‌ها/دسته‌ها را به‌روزرسانی می‌کند نه تکراری‌سازی.
 *  - بدون وابستگی خارجی: با Node خالص و PrismaClient اجرا می‌شود.
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const db = new PrismaClient();
const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, "..", "public");

/**
 * کاور مقالات: اگر فایل اختصاصی public/blog/{slug}.png موجود باشد همان استفاده
 * می‌شود؛ وگرنه از تصاویر موجود پروژه (/villas/*.jpg) استفاده می‌کنیم تا seed
 * بدون آپلود باینری هم روی هر محیطی کار کند. هر تصویر حداکثر ۲ بار استفاده شده است.
 */
const FALLBACK_COVERS = {
  "mashhad-attractions-list": "/villas/hero.jpg",
  "mashhad-travel-guide": "/villas/villa2.jpg",
  "torghabeh-guide": "/villas/villa3.jpg",
  "shandiz-guide": "/villas/villa4.jpg",
  "binalud-guide": "/villas/villa5.jpg",
  "kohsangi-mashhad-guide": "/villas/int2.jpg",
  "mellat-park-mashhad": "/villas/int1.jpg",
  "reza-bazaar-shopping-guide": "/villas/suite1.jpg",
  "haram-razavi-ziarat-guide": "/villas/villa1.jpg",
  "mashhad-with-kids": "/villas/pool1.jpg",
  "mashhad-aquarium-theme-parks": "/villas/villa6.jpg",
  "best-time-to-visit-mashhad": "/villas/int1.jpg",
  "mashhad-winter-travel": "/villas/villa7.jpg",
  "villa-rental-mashhad-guide": "/villas/villa2.jpg",
  "villa-vs-hotel-mashhad": "/villas/suite1.jpg",
  "mashhad-local-food": "/villas/int2.jpg",
  "torghabeh-shandiz-one-day": "/villas/villa3.jpg",
  "neyshabur-day-trip": "/villas/villa5.jpg",
  "mashhad-souvenirs": "/villas/hero.jpg",
  "mashhad-travel-mistakes": "/villas/villa4.jpg",
};

function coverFor(slug) {
  const custom = join(PUBLIC_DIR, "blog", `${slug}.png`);
  return existsSync(custom) ? `/blog/${slug}.png` : FALLBACK_COVERS[slug] ?? "/villas/hero.jpg";
}

// ───────────────────────── داده‌های پایه ─────────────────────────

/** ۷ دسته‌بندی بلاگ (به همین ترتیب) */
const CATEGORIES = [
  { name: "راهنمای سفر مشهد", slug: "mashhad-travel-guide", sort: 10, seo: "راهنماهای جامع سفر به مشهد؛ بودجه، زمان سفر، حمل‌ونقل و برنامه‌ریزی کامل زیارت و گشت." },
  { name: "جاهای دیدنی مشهد", slug: "mashhad-attractions", sort: 20, seo: "معرفی مکان‌های زیارتی و تفریحی مشهد با آدرس، بهترین زمان بازدید و نکات محلی." },
  { name: "طرقبه و شاندیز", slug: "torghabeh-shandiz", sort: 30, seo: "همه‌چیز درباره مناطق سرسبز طرقبه و شاندیز؛ تفریحات، رستوران‌ها، اقامتگاه‌ها و گشت‌های یک‌روزه." },
  { name: "زیارت و معنویت", slug: "ziarat-spirituality", sort: 40, seo: "راهنمای زیارت حرم مطهر رضوی، آداب زیارت و خدمات زائران مشهد." },
  { name: "سفر با خانواده و کودکان", slug: "family-travel", sort: 50, seo: "تفریحات خانوادگی مشهد؛ پارک‌ها، آکواریوم و مقصدهای مناسب سفر با کودکان." },
  { name: "اجاره ویلا و اقامت", slug: "stay-booking", sort: 60, seo: "راهنمای انتخاب و رزرو آنلاین ویلا و اقامتگاه در مشهد؛ چک‌لیست‌ها، مقایسه‌ها و قوانین." },
  { name: "دانشنامه سفر", slug: "travel-encyclopedia", sort: 70, seo: "دانشنامه سفر ویلاسنتو؛ تعریف اصطلاحات، سوغات و پاسخ پرسش‌های رایج مسافران." },
];

/** تگ‌های داغ ردیف‌های مجله (slug ثابت) */
const HOT_TAGS = [
  { name: "طرقبه و شاندیز", slug: "torghabeh-shandiz", sort: 10 },
  { name: "بینالود و اسکی", slug: "binalud-ski", sort: 20 },
  { name: "اجاره ویلا در مشهد", slug: "villa-rent-mashhad", sort: 30 },
  { name: "تفریحات خانوادگی مشهد", slug: "mashhad-family-fun", sort: 40 },
];

/** نگاشت ۲۰ مقاله: slug دسته، تگ‌ها، منتخب و ویژگی‌های نمایش (کاور با coverFor انتخاب می‌شود) */
const ARTICLES_META = [
  { num: 1,  slug: "mashhad-attractions-list",      category: "mashhad-attractions",  featured: false, hotTags: [],                                  tags: ["جاهای دیدنی مشهد", "سفر به مشهد", "اقامتگاه مشهد"] },
  { num: 2,  slug: "mashhad-travel-guide",          category: "mashhad-travel-guide", featured: true,  hotTags: ["villa-rent-mashhad"],              tags: ["سفر به مشهد", "اجاره ویلا در مشهد", "زیارت مشهد"] },
  { num: 3,  slug: "torghabeh-guide",               category: "torghabeh-shandiz",    featured: true,  hotTags: ["torghabeh-shandiz"],               tags: ["طرقبه", "شاندیز", "ویلا طرقبه"] },
  { num: 4,  slug: "shandiz-guide",                 category: "torghabeh-shandiz",    featured: false, hotTags: ["torghabeh-shandiz"],               tags: ["شاندیز", "رستوران‌های شاندیز", "ویلا شاندیز"] },
  { num: 5,  slug: "binalud-guide",                 category: "mashhad-attractions",  featured: false, hotTags: ["binalud-ski"],                     tags: ["بینالود", "اسکی بینالود", "شاندیز"] },
  { num: 6,  slug: "kohsangi-mashhad-guide",        category: "mashhad-attractions",  featured: false, hotTags: [],                                  tags: ["کوهسنگی", "جاهای دیدنی مشهد"] },
  { num: 7,  slug: "mellat-park-mashhad",           category: "mashhad-attractions",  featured: false, hotTags: ["mashhad-family-fun"],              tags: ["پارک ملت", "تفریحات خانوادگی مشهد"] },
  { num: 8,  slug: "reza-bazaar-shopping-guide",    category: "mashhad-attractions",  featured: false, hotTags: [],                                  tags: ["بازار رضا", "خرید در مشهد", "سوغات مشهد"] },
  { num: 9,  slug: "haram-razavi-ziarat-guide",     category: "ziarat-spirituality",  featured: true,  hotTags: [],                                  tags: ["حرم مطهر رضوی", "زیارت مشهد", "سفر به مشهد"] },
  { num: 10, slug: "mashhad-with-kids",             category: "family-travel",        featured: false, hotTags: ["mashhad-family-fun"],              tags: ["سفر با کودکان", "تفریحات خانوادگی مشهد"] },
  { num: 11, slug: "mashhad-aquarium-theme-parks",  category: "family-travel",        featured: false, hotTags: ["mashhad-family-fun"],              tags: ["آکواریوم مشهد", "تفریحات خانوادگی مشهد"] },
  { num: 12, slug: "best-time-to-visit-mashhad",    category: "mashhad-travel-guide", featured: false, hotTags: ["binalud-ski"],                     tags: ["بهترین زمان سفر", "سفر به مشهد", "بینالود"] },
  { num: 13, slug: "mashhad-winter-travel",         category: "mashhad-travel-guide", featured: false, hotTags: ["binalud-ski"],                     tags: ["سفر زمستانی", "بینالود", "اسکی بینالود"] },
  { num: 14, slug: "villa-rental-mashhad-guide",    category: "stay-booking",         featured: true,  hotTags: ["villa-rent-mashhad"],              tags: ["اجاره ویلا در مشهد", "رزرو ویلا مشهد", "اقامتگاه مشهد"] },
  { num: 15, slug: "villa-vs-hotel-mashhad",        category: "stay-booking",         featured: false, hotTags: ["villa-rent-mashhad"],              tags: ["ویلا یا هتل", "اجاره ویلا در مشهد", "اقامتگاه مشهد"] },
  { num: 16, slug: "mashhad-local-food",            category: "mashhad-travel-guide", featured: false, hotTags: [],                                  tags: ["غذای محلی مشهد", "رستوران‌های مشهد", "سفر به مشهد"] },
  { num: 17, slug: "torghabeh-shandiz-one-day",     category: "torghabeh-shandiz",    featured: false, hotTags: ["torghabeh-shandiz"],               tags: ["طرقبه", "شاندیز", "گشت یک‌روزه"] },
  { num: 18, slug: "neyshabur-day-trip",            category: "mashhad-travel-guide", featured: false, hotTags: [],                                  tags: ["نیشابور", "سفر یک‌روزه", "جاهای دیدنی نیشابور"] },
  { num: 19, slug: "mashhad-souvenirs",             category: "travel-encyclopedia",  featured: false, hotTags: [],                                  tags: ["سوغات مشهد", "زعفران", "خرید در مشهد"] },
  { num: 20, slug: "mashhad-travel-mistakes",       category: "travel-encyclopedia",  featured: false, hotTags: ["villa-rent-mashhad"],              tags: ["سفر به مشهد", "راهنمای سفر", "اقامتگاه مشهد"] },
];

/** سوالات متداول بلاگ (دسته BLOG) — مشهد‌محور */
const FAQS = [
  { question: "بهترین زمان برای اجاره ویلا در مشهد چه فصلی است؟", answer: "بهار و اوایل پاییز هوای مشهد معتدل‌ترین حالت را دارد و برای ترکیب زیارت و گشت‌های طبیعت اطراف مثل طرقبه و شاندیز عالی است. تابستان‌ها گرما و جمعیت زیاد و زمستان‌ها برف بینالود و قیمت‌های معمولاً پایین‌تر اقامت را در پی دارد؛ اگر به دنبال قیمت بهتر هستید، غیر از ایام پیک مذهبی و تعطیلات رسمی، تقریباً همیشه ظرفیت آزاد پیدا می‌کنید. برای اطمینان، تاریخ ورود و خروج خود را در صفحه اقامتگاه‌های ویلاسنتو انتخاب کنید و خالی بودن تقویم را به‌صورت زنده ببینید.", category: "BLOG", sort: 10 },
  { question: "برای خانواده‌های زیارتی، کدام محله مشهد برای اقامت مناسب‌تر است؟", answer: "اگر اولویت شما پیاده رفتن تا حرم مطهر رضوی است، محدوده‌های نزدیک به صحن‌های حرم و خیابان‌های اطراف بهترین گزینه‌اند. اگر سفرتان ترکیبی از زیارت و تفریح خانوادگی است، محله‌های وکیل‌آباد و کوهسنگی فاصله متعادلی بین حرم، پارک‌ها و مراکز خرید دارند. خانواده‌هایی که طبیعت و هوای خنک برایشان مهم‌تر است معمولاً ویلاهای طرقبه و شاندیز را انتخاب می‌کنند. چک‌لیست کامل انتخاب را در مقاله «اجاره ویلا در مشهد» بلاگ ویلاسنتو بخوانید.", category: "BLOG", sort: 20 },
  { question: "فاصله طرقبه و شاندیز تا حرم مطهر رضوی چقدر است؟", answer: "طرقبه و شاندیز در جنوب‌غرب مشهد و در دامنه‌های بینالود قرار دارند و فاصله‌شان تا حرم در حالت عادی ترافیک معمولاً حدود ۳۰ تا ۴۵ دقیقه رانندگی است؛ در ایام پیک و ساعت‌های شلوغ ممکن است بیشتر شود. اگر برنامه‌تان زیارت روزانه دارد، بهتر است اقامتگاهی با دسترسی سریع به بزرگراه‌های اصلی انتخاب کنید یا شب‌ها در شهر و گشت‌های طبیعت را به یک برنامه یک‌روزه اختصاص دهید؛ برنامه کامل آن در مقاله «یک‌روزه در طرقبه و شاندیز» آمده است.", category: "BLOG", sort: 30 },
  { question: "رزرو ویلا در ویلاسنتو چگونه انجام می‌شود؟", answer: "در ویلاسنتو ابتدا مقصد، تاریخ ورود و خروج شمسی و تعداد مهمانان را در صفحه اقامتگاه‌ها انتخاب می‌کنید، سپس از بین اقامتگاه‌های تأییدشده با قیمت هر شب شفاف، تقویم آزاد و امکانات کامل، ویلا مورد نظر را رزرو می‌کنید. کل فرایند آنلاین است؛ بدون واسطه تلفنی و با اطلاع‌رسانی وضعیت رزرو. برای شروع، فهرست اقامتگاه‌های مشهد را ببینید و راهنمای کامل انتخاب را در دسته «اجاره ویلا و اقامت» بلاگ بخوانید.", category: "BLOG", sort: 40 },
  { question: "آیا اجاره ویلا در مشهد برای اقامت‌های بلندمدت به‌صرفه‌تر از هتل است؟", answer: "برای اقامت‌های بیش از چند شب، معمولاً بله؛ یک ویلا با آشپزخانه به شما اجازه می‌دهد هزینه غذا را کنترل کنید و به‌جای چند اتاق هتل، یک فضای کامل خانوادگی با پارکینگ و حیاط داشته باشید. برای زیارت‌های طولانی، ویلاهای محدوده‌های نزدیک حرم یا ویلاهای آرام طرقبه و شاندیز انتخاب رایج زائران است. مقایسه کامل هزینه و تجربه در مقاله «ویلا یا هتل در مشهد؟» آمده است.", category: "BLOG", sort: 50 },
  { question: "برای سفر زمستانی به مشهد، ویلا یا هتل بهتر است؟", answer: "زمستان مشهد برای سفر جذاب است؛ هوای شهر معتدل‌تر از بیشتر شهرهاست و دامنه‌های بینالود پوشیده از برف می‌شود. اگر برنامه اسکی و کوه‌گردی دارید، ویلا با شومینه یا سیستم گرمایش قوی در طرقبه و شاندیز تجربه بهتری می‌دهد و شب‌های طولانی زمستانی در فضای خانوادگی راحت‌تر می‌گذرد. اگر سفرتان صرفاً زیارت کوتاه‌مدت است و نزدیکی به حرم اولویت اول است، اقامتگاه‌های مرکز شهر عملی‌ترند.", category: "BLOG", sort: 60 },
  { question: "چطور اقامتگاه‌های معتبر را از آگهی‌های نامعتبر تشخیص بدهم؟", answer: "سه نشانه مهم دارد: تصاویر واقعی و کامل از همه اتاق‌ها و امکانات، تقویم و قیمت شفاف در سایت، و امکان گفتگو و اطمینان قبل از پرداخت. در ویلاسنتو اقامتگاه‌ها پیش از انتشار بررسی می‌شوند و نظرات مهمانان قبلی در صفحه هر اقامتگاه نمایش داده می‌شود. از پرداخت‌های خارج از سیستم و آگهی‌های بدون اطلاعات کامل اجتناب کنید؛ چک‌لیست کامل را در مقاله «اجاره ویلا در مشهد» بخوانید.", category: "BLOG", sort: 70 },
];

/** مناطق گردشگری مشهد (children of mashhad-county) — additive */
const MASHHAD_REGIONS = [
  { name: "طرقبه", nameEn: "torghabeh", type: "AREA", sort: 10, description: "منطقه سرسبز ییلاقی جنوب‌غرب مشهد در دامنه بینالود؛ مقصد اصلی گشت خانوادگی و اقامت ویلا." },
  { name: "شاندیز", nameEn: "shandiz", type: "AREA", sort: 11, description: "شهر ییلاقی معروف با رستوران‌ها، تله‌کابین و مناظر کوهستانی در مسیر بینالود." },
  { name: "بینالود", nameEn: "binalud", type: "AREA", sort: 12, description: "رشته‌کوه بینالود؛ پیست اسکی و تابستان کوه‌پیمایی در شمال‌غرب نیشابور و غرب مشهد." },
  { name: "کوهسنگی", nameEn: "kohsangi", type: "AREA", sort: 13, description: "پارک سنگی معروف جنوب مشهد با تخته‌سنگ‌های گرانیت و فضای خانوادگی." },
  { name: "وکیل‌آباد", nameEn: "vakil-abad", type: "AREA", sort: 14, description: "بلوار و محله پرتردد و مدرن غرب مشهد؛ نزدیک به پارک ملت و مراکز خرید." },
];

/** شهرهای پر بازدید خراسان رضوی (Region CITY زیر استان) — additive */
const KHORASAN_CITIES = [
  { name: "نیشابور", nameEn: "neyshabur", countyEn: "neyshabur-county", sort: 10, description: "شهر فیروزه و آرامگاه عمر خیام و عطار؛ مقصد سفرهای یک‌روزه از مشهد." },
  { name: "تربت حیدریه", nameEn: "torbat-heydarieh", countyEn: "torbat-heydarieh-county", sort: 11, description: "شهر تاریخی جنوب خراسان رضوی، راه کرمان و سیستان." },
  { name: "تربت جام", nameEn: "torbat-jam", countyEn: "torbat-jam-county", sort: 12, description: "شهر مولانا عبدالرحمان جامی و مجموعه تاریخی سنگ‌بست در شرق استان." },
  { name: "سرخس", nameEn: "sarakhs", countyEn: "sarakhs-county", sort: 13, description: "مرز مشترک ایران و ترکمنستان در شمال‌شرق استان با جاذبه‌های تاریخی." },
  { name: "قوچان", nameEn: "ghoochan", countyEn: "ghoochan-county", sort: 14, description: "شهر شمال خراسان رضوی با طبیعت کوهستانی و تاریخ اشکانی." },
  { name: "چناران", nameEn: "chenaran", countyEn: "chenaran-county", sort: 15, description: "شهر بین مشهد و قوچان در دامنه بینالود." },
];

// ───────────────────────── helpers ─────────────────────────

function tagSlugOf(name) {
  // نسخه ساده‌شده هماهنگ با src/lib/articleTag.ts (برای تگ‌های seed همان جدول ثابت کافی است)
  const map = {
    "طرقبه و شاندیز": "torghabeh-shandiz", "بینالود و اسکی": "binalud-ski",
    "اجاره ویلا در مشهد": "villa-rent-mashhad", "تفریحات خانوادگی مشهد": "mashhad-family-fun",
    "طرقبه": "torghabeh", "شاندیز": "shandiz", "بینالود": "binalud", "کوهسنگی": "kohsangi",
    "مشهد": "mashhad", "سفر به مشهد": "mashhad-travel", "زیارت مشهد": "mashhad-ziarat",
    "حرم مطهر رضوی": "haram-razavi", "جاهای دیدنی مشهد": "mashhad-attractions",
    "اقامتگاه مشهد": "mashhad-stay", "رزرو ویلا مشهد": "mashhad-villa-booking",
    "ویلا طرقبه": "torghabeh-villa", "ویلا شاندیز": "shandiz-villa",
    "اسکی بینالود": "binalud-ski-resort", "سفر زمستانی": "winter-travel",
    "بهترین زمان سفر": "best-travel-time", "سفر با کودکان": "travel-with-kids",
    "آکواریوم مشهد": "mashhad-aquarium", "پارک ملت": "mellat-park",
    "بازار رضا": "reza-bazaar", "خرید در مشهد": "mashhad-shopping",
    "سوغات مشهد": "mashhad-souvenirs", "زعفران": "saffron", "نیشابور": "neyshabur",
    "سفر یک‌روزه": "one-day-trip", "جاهای دیدنی نیشابور": "neyshabur-attractions",
    "غذای محلی مشهد": "mashhad-local-food", "رستوران‌های مشهد": "mashhad-restaurants",
    "رستوران‌های شاندیز": "shandiz-restaurants", "گشت یک‌روزه": "one-day-tour",
    "ویلا یا هتل": "villa-vs-hotel", "راهنمای سفر": "travel-guide",
  };
  const clean = String(name).normalize("NFC").trim();
  if (map[clean]) return map[clean];
  // fallback: بدون نویسه‌گردانی، هش کوتاه پایدار
  let h = 0;
  for (let i = 0; i < clean.length; i++) h = (h * 31 + clean.charCodeAt(i)) | 0;
  return `tag-${Math.abs(h).toString(36).slice(0, 8)}`;
}

function loadArticles() {
  const parts = [1, 2, 3, 4].map((n) => join(__dirname, "article-content", `part${n}.json`));
  const all = [];
  for (const p of parts) {
    if (!existsSync(p)) throw new Error(`فایل محتوا پیدا نشد: ${p}`);
    const data = JSON.parse(readFileSync(p, "utf8"));
    all.push(...(data.articles ?? []));
  }
  if (all.length !== 20) throw new Error(`انتظار ۲۰ مقاله، ${all.length} یافت شد`);
  return all;
}

/**
 * ساخت ردیف Region با نامک لاتین تمیز — همیشه ایجاد می‌شود مگر با همین nameEn
 * موجود باشد. ردیف‌های iran-city-* سایت دست‌نخورده می‌مانند؛ بلوک‌های بلاگ و
 * لینک‌های مقاله‌ها به نامک‌های تمیز (torghabeh/neyshabur/…) ارجاع می‌دهند.
 */
async function ensureRegion({ name, nameEn, type, sort, description, parentId, provinceId }) {
  const exists = await db.region.findUnique({ where: { nameEn }, select: { id: true } });
  if (exists) { console.log(`  • region exists: ${nameEn}`); return exists.id; }
  const row = await db.region.create({
    data: { name, nameEn, type, sort, description, parentId: parentId ?? null, provinceId: provinceId ?? null, isActive: true, geoStatus: "UNVERIFIED" },
  });
  console.log(`  + region ${nameEn}`);
  return row.id;
}

// ───────────────────────── main ─────────────────────────

async function main() {
  console.log("🌱 Seeding VillaSento blog (articles)…");

  // ── 0) مناطق واقعی خراسان رضوی (additive — فقط در صورت نبود) ──
  const county = await db.region.findFirst({ where: { nameEn: "mashhad-county" }, select: { id: true } });
  const province = await db.region.findFirst({ where: { nameEn: "razavi-khorasan", type: "PROVINCE" }, select: { id: true } });
  for (const r of MASHHAD_REGIONS) {
    await ensureRegion({ name: r.name, nameEn: r.nameEn, type: r.type, sort: r.sort, description: r.description, parentId: county?.id ?? null, provinceId: province?.id ?? null });
  }
  for (const c of KHORASAN_CITIES) {
    // شهرستان هر شهر (الگوی mashhad-county) — بدون parentId درست، صفحه /region/{slug}
    // به‌دلیل کوئری sibling با همه Regionها دچار خطای P2029 پرامیسا می‌شود.
    const countyId = await ensureRegion({ name: `شهرستان ${c.name}`, nameEn: c.countyEn, type: "COUNTY", sort: c.sort, description: `شهرستان ${c.name} در استان خراسان رضوی.`, parentId: province?.id ?? null, provinceId: province?.id ?? null });
    const cityId = await ensureRegion({ name: c.name, nameEn: c.nameEn, type: "CITY", sort: c.sort, description: c.description, parentId: countyId, provinceId: province?.id ?? null });
    // ردیف‌های ساخته‌شده در اجراهای قبلی بدون والد: اصلاح افزایشی
    if (cityId) {
      await db.region.updateMany({ where: { nameEn: c.nameEn, parentId: null }, data: { parentId: countyId } });
    }
  }

  // ── 1) دسته‌بندی‌ها (upsert) ──
  // دسته‌های قدیمی (بلاگ املاک) به انتهای فهرست می‌روند تا دسته‌های مشهد‌محور اول باشند
  const LEGACY_CATEGORY_SORTS = { "buy-guide": 80, "rent-guide": 81, "legal": 82 };
  const catBySlug = {};
  for (const c of CATEGORIES) {
    const cat = await db.articleCategory.upsert({
      where: { slug: c.slug },
      update: { name: c.name, sort: c.sort },
      create: { name: c.name, slug: c.slug, sort: c.sort },
    });
    catBySlug[c.slug] = cat;
    console.log(`  ✓ دسته: ${c.name}`);
  }
  for (const [slug, sort] of Object.entries(LEGACY_CATEGORY_SORTS)) {
    await db.articleCategory.updateMany({ where: { slug }, data: { sort } }).catch(() => {});
  }

  // ── 2) تگ‌های داغ (upsert) ──
  const tagBySlug = {};
  for (const t of HOT_TAGS) {
    const tag = await db.articleTag.upsert({
      where: { slug: t.slug },
      update: { name: t.name, isHot: true, sort: t.sort },
      create: { name: t.name, slug: t.slug, isHot: true, sort: t.sort },
    });
    tagBySlug[t.slug] = tag;
    console.log(`  ✓ تگ داغ: ${t.name}`);
  }

  // ── 3) مقاله‌ها ──
  const articles = loadArticles();
  const byNum = Object.fromEntries(articles.map((a) => [a.num, a]));
  let created = 0, updated = 0;

  for (const meta of ARTICLES_META) {
    const src = byNum[meta.num];
    if (!src) throw new Error(`مقاله شماره ${meta.num} در فایل‌های محتوا نیست`);
    if (src.slug !== meta.slug) throw new Error(`عدم تطابق slug مقاله ${meta.num}: ${src.slug} ≠ ${meta.slug}`);

    const daysAgo = 63 - meta.num * 3;
    const publishedAt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    publishedAt.setHours(9 + (meta.num % 6), 30, 0, 0);
    const viewCount = 120 + ((meta.num * 137) % 780);

    const allTagNames = [...new Set([...meta.tags, ...(meta.hotTags.map((s) => HOT_TAGS.find((t) => t.slug === s)?.name ?? ""))].filter(Boolean))];

    const payload = {
      title: src.title, slug: src.slug,
      excerpt: src.excerpt, content: src.content,
      coverUrl: coverFor(src.slug),
      categoryId: catBySlug[meta.category]?.id ?? null,
      tags: allTagNames.join(","),
      isPublished: true,
      isFeatured: meta.featured,
      featuredAt: meta.featured ? publishedAt : null,
      publishedAt,
      viewCount,
    };

    const existing = await db.article.findUnique({ where: { slug: src.slug }, select: { id: true } });
    const saved = existing
      ? await db.article.update({ where: { id: existing.id }, data: payload })
      : await db.article.create({ data: payload });
    existing ? updated++ : created++;

    // m2m تگ‌ها: همه تگ‌های مقاله (+ تگ داغ) را ensure و لینک می‌کنیم
    const linkIds = [];
    for (const name of allTagNames) {
      const slug = tagSlugOf(name);
      const tag = await db.articleTag.upsert({
        where: { slug },
        update: { name },
        create: { name, slug, isHot: Boolean(tagBySlug[slug]), sort: tagBySlug[slug] ? tagBySlug[slug].sort : 100 },
      });
      linkIds.push(tag.id);
    }
    await db.articleTagOnArticle.deleteMany({ where: { articleId: saved.id } });
    if (linkIds.length) {
      await db.articleTagOnArticle.createMany({ data: linkIds.map((tagId) => ({ articleId: saved.id, tagId })) });
    }
    console.log(`  ✓ [${meta.num}] ${src.title} (${existing ? "update" : "create"}, ${allTagNames.length} تگ)`);
  }

  // ── 4) سوالات متداول بلاگ (بدون تکرار) ──
  for (const f of FAQS) {
    const exists = await db.faq.findFirst({ where: { question: f.question }, select: { id: true } });
    if (exists) { console.log(`  • faq exists: ${f.question.slice(0, 30)}…`); continue; }
    await db.faq.create({ data: f });
    console.log(`  + faq: ${f.question.slice(0, 40)}…`);
  }

  const stats = {
    categories: await db.articleCategory.count(),
    tags: await db.articleTag.count(),
    articles: await db.article.count(),
    hotLinks: await db.articleTagOnArticle.count({ where: { tag: { isHot: true } } }),
    faqs: await db.faq.count(),
  };
  console.log("\n✅ Blog seed complete:", stats, `(created=${created}, updated=${updated})`);
}

main()
  .catch((e) => { console.error("❌ seed failed:", e); process.exit(1); })
  .finally(() => db.$disconnect());
