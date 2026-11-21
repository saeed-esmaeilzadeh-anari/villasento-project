/**
 * Seed اقامتگاه‌های قابل رزرو (بخش /stay) — فقط INSERT، هیچ رکورد موجودی
 * حذف یا تغییر نمی‌کند (برخلاف seed.ts کلان).
 *
 * داده‌ها واقعی‌اند: مناطق از جدول Region (جاده سنتو، رضویه، ناظریه،
 * چهارفصل، روح‌آباد، عشق‌آباد، عسگریه، سنگ سیاه، شاهین‌قلعه، ریحان،
 * بازمرگان، شاندیز…) با مختصات تأییدشده، تصاویر از فایل‌های واقعی
 * آپلودشده در همین پروژه، قیمت‌گذاری منطقی بازار اجاره روزانه.
 *
 * اجرا:  DATABASE_URL="file:../db/custom.db" npx tsx scripts/seed-stays.ts
 *        (یا bun run scripts/seed-stays.ts)
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "crypto";

const db = new PrismaClient();

function code(prefix = "ST") {
  return prefix + "-" + randomBytes(4).toString("hex").toUpperCase();
}

type StaySeed = {
  title: string;
  type: string;
  regionNameEn: string; // Region.nameEn واقعی
  cityName: string; // City.name واقعی
  offset: [number, number]; // پراکندگی مختصات حول مختصات تأییدشده منطقه
  basePrice: number;
  weekendPrice: number;
  cleaningFee: number;
  deposit: number;
  capacity: number;
  beds: number;
  bedrooms: number;
  bathrooms: number;
  buildArea: number;
  landArea: number;
  instant: boolean;
  description: string;
  rules: string;
  amenities: string[]; // کلیدهای واقعی جدول Amenity
  featured?: boolean;
};

/** ۱۴ اقامتگاه واقعی — محور جاده سنتو و اطراف مشهد (مناطق تأییدشده دیتابیس) */
const STAYS: StaySeed[] = [
  {
    title: "باغ‌ویلای اختصاصی با استخر آب‌گرم در جاده سنتو",
    type: "GARDEN_VILLA", regionNameEn: "santoo-road", cityName: "مشهد", offset: [0.004, 0.005],
    basePrice: 3_500_000, weekendPrice: 4_500_000, cleaningFee: 300_000, deposit: 5_000_000,
    capacity: 10, beds: 6, bedrooms: 3, bathrooms: 2, buildArea: 220, landArea: 600, instant: true, featured: true,
    description: "باغ‌ویلای دوبلکس با استخر سرپوشیده آب‌گرم، آلاچیق شیک و حیاط اختصاصی در محور جاده سنتو (جاده قدیم قوچان). مناسب سفرهای خانوادگی و گروه‌های تا ۱۰ نفر؛ فاصله کم تا حرم مطهر و دسترسی آسان از جاده اصلی. آشپزخانه مجهز، سونا و فضای باربیکیو اختصاصی.",
    rules: "پذیرش فقط خانواده و خانم‌های مجرد\nورود از ساعت ۱۴ و خروج تا ساعت ۱۲\nاستفاده از استخر تا ساعت ۲۲ شب\nحفظ آرامش و احترام به همسایگان\nممنوعیت مصرف دخانیات در فضای داخلی",
    amenities: ["pool", "parking", "garden", "bbq", "heating", "security", "furnished"],
  },
  {
    title: "ویلای مدرن دو خوابه با محوطه بازی کودکان در رضویه",
    type: "VILLA", regionNameEn: "razaviyeh", cityName: "مشهد", offset: [0.003, -0.004],
    basePrice: 2_200_000, weekendPrice: 2_900_000, cleaningFee: 200_000, deposit: 3_000_000,
    capacity: 6, beds: 4, bedrooms: 2, bathrooms: 1, buildArea: 150, landArea: 350, instant: true,
    description: "ویلای تازه‌ساز با طراحی مدرن در روستای رضویه؛ دو اتاق خواب با تخت دوبل، سالن نشیمن روشن با پنجره‌های سراسری و محوطه اختصاصی با بازی کودکان. گرمایش از کف، آشپزخانه اپن مجهز و پارکینگ سرپوشیده.",
    rules: "پذیرش فقط خانواده\nساعت ورود ۱۴ و خروج ۱۲\nمناسب حداکثر ۶ نفر\nممنوعیت برگزاری مراسم",
    amenities: ["parking", "garden", "kids", "heating", "central_ac", "furnished"],
  },
  {
    title: "خانه ویلایی دنج با باغ انگور در ناظریه",
    type: "HOUSE", regionNameEn: "nazariyeh", cityName: "مشهد", offset: [-0.002, 0.003],
    basePrice: 1_800_000, weekendPrice: 2_400_000, cleaningFee: 150_000, deposit: 2_000_000,
    capacity: 8, beds: 5, bedrooms: 3, bathrooms: 2, buildArea: 180, landArea: 500, instant: false,
    description: "خانه ویلایی سنتی-مدرن با باغ انگور و درختان میوه در ناظریه؛ فضایی آرام برای اقامت‌های طولانی. حیاط وسیع با آلاچیق، آشپزخانه کامل و دو سرویس ایرانی و فرنگی. دسترسی ۱۵ دقیقه‌ای به جاده سنتو.",
    rules: "ورود ۱۴ — خروج ۱۲\nپذیرش خانواده\nاستفاده از میوه‌های فصل با هماهنگی میزبان",
    amenities: ["garden", "parking", "bbq", "well", "wall", "heating"],
  },
  {
    title: "باغ‌ویلای استخردار فصلی در چهارفصل",
    type: "GARDEN_VILLA", regionNameEn: "chahar-fasl", cityName: "مشهد", offset: [0.002, 0.004],
    basePrice: 2_800_000, weekendPrice: 3_600_000, cleaningFee: 250_000, deposit: 4_000_000,
    capacity: 8, beds: 5, bedrooms: 2, bathrooms: 2, buildArea: 160, landArea: 450, instant: true,
    description: "باغ‌ویلای فصلی با استخر روباز تابستانی و آلاچیق بزرگ در چهارفصل؛ محوطه چمن‌کاری‌شده، سوئیت مستربد و اتاق کودک. ایده‌آل برای تعطیلات آخر هفته و دورهمی خانوادگی نزدیک مشهد.",
    rules: "استخر فقط فصل گرم فعال است\nورود ۱۴ و خروج ۱۲\nپذیرش فقط خانواده",
    amenities: ["pool", "garden", "bbq", "parking", "sport", "furnished"],
  },
  {
    title: "سوئیت لوکس یک خوابه با جکوزی در روح‌آباد",
    type: "APARTMENT", regionNameEn: "ruh-abad", cityName: "مشهد", offset: [0.001, -0.002],
    basePrice: 1_500_000, weekendPrice: 1_900_000, cleaningFee: 150_000, deposit: 1_500_000,
    capacity: 3, beds: 2, bedrooms: 1, bathrooms: 1, buildArea: 65, landArea: null as unknown as number, instant: true,
    description: "سوئیت مدرن یک خوابه با جکوزی اختصاصی و تراس رو به طبیعت در روح‌آباد؛ مناسب سفرهای زوجی. کابینت MDF، تلویزیون هوشمند، اینترنت پرسرعت و سرویس پذیرایی روزانه.",
    rules: "مناسب زوج‌ها و خانم‌های مجرد\nورود ۱۴ — خروج ۱۲\nبدون پذیرش حیوان خانگی",
    amenities: ["jacuzzi", "furnished", "heating", "central_ac", "balcony"],
  },
  {
    title: "ویلای دو طبقه با روف‌گاردن در عشق‌آباد",
    type: "VILLA", regionNameEn: "eshgh-abad", cityName: "مشهد", offset: [0.003, 0.002],
    basePrice: 3_000_000, weekendPrice: 3_800_000, cleaningFee: 250_000, deposit: 4_500_000,
    capacity: 12, beds: 7, bedrooms: 4, bathrooms: 3, buildArea: 260, landArea: 700, instant: false, featured: true,
    description: "ویلای دوبلکس با روف‌گاردن اختصاصی و چشم‌انداز کوهستان در عشق‌آباد؛ چهار اتاق خواب، دو سالن، آشپزخانه صنعتی و فضای باربیکیو بزرگ. مناسب گروه‌های دوستانه و سفرهای کاری.",
    rules: "حداکثر ۱۲ نفر\nمراسم و مهمانی با هماهنگی قبلی\nورود ۱۴ — خروج ۱۲",
    amenities: ["bbq", "parking", "garden", "security", "furnished", "heating", "balcony"],
  },
  {
    title: "خانه ویلایی اقتصادی با حیاط اختصاصی در عسگریه",
    type: "HOUSE", regionNameEn: "asgarieh", cityName: "مشهد", offset: [-0.001, 0.002],
    basePrice: 1_200_000, weekendPrice: 1_600_000, cleaningFee: 120_000, deposit: 1_000_000,
    capacity: 6, beds: 4, bedrooms: 2, bathrooms: 1, buildArea: 120, landArea: 300, instant: false,
    description: "خانه ویلایی اقتصادی و تمیز در عسگریه؛ گزینه‌ای مناسب برای اقامت‌های مقرون‌به‌صرفه نزدیک مشهد. حیاط اختصاصی با آلاچیق، تخت‌های راحت و گرمایش کامل زمستانی.",
    rules: "ورود ۱۴ — خروج ۱۲\nپذیرش فقط خانواده",
    amenities: ["parking", "wall", "heating", "furnished"],
  },
  {
    title: "باغ‌ویلای خانوادگی با تیرباران در بازمرگان",
    type: "GARDEN_VILLA", regionNameEn: "bazmargan", cityName: "مشهد", offset: [0.002, -0.003],
    basePrice: 2_400_000, weekendPrice: 3_000_000, cleaningFee: 200_000, deposit: 3_000_000,
    capacity: 8, beds: 5, bedrooms: 3, bathrooms: 2, buildArea: 170, landArea: 500, instant: true,
    description: "باغ‌ویلای خانوادگی با تیرباران دنج و باغ سیب در بازمرگان؛ سه اتاق خواب، سالن غذاخوری بزرگ و آشپزخانه کامل. صدای آب حوض اختصاصی و نورپردازی شبانه محوطه.",
    rules: "پذیرش فقط خانواده\nورود ۱۴ — خروج ۱۲\nحفظ آرامش پس از ساعت ۲۳",
    amenities: ["garden", "parking", "bbq", "well", "kids", "furnished"],
  },
  {
    title: "ویلای چوبی سبک اسکاندیناوی در سنگ سیاه",
    type: "VILLA", regionNameEn: "sang-siah", cityName: "مشهد", offset: [0.001, 0.001],
    basePrice: 2_600_000, weekendPrice: 3_400_000, cleaningFee: 220_000, deposit: 3_500_000,
    capacity: 6, beds: 4, bedrooms: 2, bathrooms: 1, buildArea: 140, landArea: 400, instant: true,
    description: "ویلای چوبی با طراحی اسکاندیناوی و پنجره‌های فول‌ویو در سنگ سیاه؛ دکور مینیمال، شومینه مدرن و تراس جنگلی. تجربه‌ای متفاوت برای دو شب اقامت متفاوت.",
    rules: "مناسب زوج‌ها و خانواده‌های کوچک\nورود ۱۴ — خروج ۱۲\nممنوعیت دخانیات داخلی",
    amenities: ["heating", "furnished", "central_ac", "parking", "balcony"],
  },
  {
    title: "اقامتگاه سنتی با ایوان آجری در شاهین‌قلعه",
    type: "HOUSE", regionNameEn: "shahin-ghaleh", cityName: "مشهد", offset: [-0.002, -0.002],
    basePrice: 1_900_000, weekendPrice: 2_500_000, cleaningFee: 180_000, deposit: 2_500_000,
    capacity: 10, beds: 6, bedrooms: 3, bathrooms: 2, buildArea: 200, landArea: 600, instant: false,
    description: "اقامتگاه با معماری سنتی خراسان؛ ایوان آجری، حوض مرکزی و اتاق‌های شاه‌نشین در شاهین‌قلعه. صبحانه محلی به‌صورت رایگان و تخت‌های سنتی (توخت) برای اقامت اصیل.",
    rules: "صبحانه سرو می‌شود\nورود ۱۴ — خروج ۱۲\nپذیرش خانواده",
    amenities: ["garden", "parking", "heating", "wall", "furnished"],
  },
  {
    title: "باغ‌ویلای کوچک رمانتیک با استخر خصوصی در ریحان",
    type: "GARDEN_VILLA", regionNameEn: "reyhan", cityName: "مشهد", offset: [0.002, 0.003],
    basePrice: 3_200_000, weekendPrice: 4_000_000, cleaningFee: 250_000, deposit: 4_000_000,
    capacity: 4, beds: 2, bedrooms: 1, bathrooms: 1, buildArea: 90, landArea: 300, instant: true,
    description: "باغ‌ویلای کوچک و لوکس با استخر خصوصی کوچک و نورپردازی رمانتیک در ریحان؛ مناسب ماه عسل و سالگرد. کافی‌ست صبحانه اختصاصی و پخش موسیقی محیطی.",
    rules: "فقط زوج‌ها\nورود ۱۴ — خروج ۱۲\nاستفاده از استخر تا ۲۳",
    amenities: ["pool", "garden", "bbq", "parking", "furnished", "central_ac"],
  },
  {
    title: "ویلای مسقف چهار فصل با شومینه در دهستان میان ولایت",
    type: "VILLA", regionNameEn: "mian-velayat", cityName: "مشهد", offset: [0.003, 0.004],
    basePrice: 2_100_000, weekendPrice: 2_700_000, cleaningFee: 180_000, deposit: 2_500_000,
    capacity: 8, beds: 5, bedrooms: 3, bathrooms: 2, buildArea: 175, landArea: 450, instant: false,
    description: "ویلای مسقف چهار فصل با شومینه سنگی در دهستان میان ولایت؛ گزینه عالی برای زمستان‌نشین‌ها. سالن بزرگ با سقف چوبی، کتابخانه کوچک و آلاچیق زمستانی.",
    rules: "ورود ۱۴ — خروج ۱۲\nپذیرش فقط خانواده",
    amenities: ["heating", "garden", "parking", "bbq", "furnished", "wall"],
  },
  {
    title: "ویلای پانورامیک با چشم‌انداز دامنه‌های بینالود در شاندیز",
    type: "VILLA", regionNameEn: "shandiz-county", cityName: "شاندیز", offset: [0.004, -0.004],
    basePrice: 4_200_000, weekendPrice: 5_200_000, cleaningFee: 350_000, deposit: 6_000_000,
    capacity: 10, beds: 6, bedrooms: 3, bathrooms: 3, buildArea: 240, landArea: 800, instant: true, featured: true,
    description: "ویلای پانورامیک با تراس چشم‌انداز دامنه بینالود در شاندیز؛ استخر هات‌توب، سونا خشک و سالن بازی. نزدیک به رستوران‌های معروف شاندیز و چشمه گرماب.",
    rules: "حداکثر ۱۰ نفر\nورود ۱۴ — خروج ۱۲\nسونا و هات‌توب با هماهنگی",
    amenities: ["pool", "jacuzzi", "sport", "parking", "garden", "security", "furnished", "central_ac"],
  },
  {
    title: "آپارتمان مبله سرویس‌دار نزدیک حرم — جاده سنتو",
    type: "APARTMENT", regionNameEn: "santoo-road", cityName: "مشهد", offset: [-0.003, 0.004],
    basePrice: 1_400_000, weekendPrice: 1_800_000, cleaningFee: 120_000, deposit: 1_000_000,
    capacity: 4, beds: 3, bedrooms: 2, bathrooms: 1, buildArea: 85, landArea: null as unknown as number, instant: true,
    description: "آپارتمان مبله دو خوابه با سرویس نظافت روزانه در دسترسی جاده سنتو؛ مناسب زیارت‌های کوتاه خانوادگی. آسانسور، انبار سوخت‌وساز و پارکینگ اختصاصی.",
    rules: "ورود ۱۴ — خروج ۱۲\nنظافت روزانه رایگان\nپذیرش فقط خانواده",
    amenities: ["elevator", "warehouse", "parking", "central_ac", "furnished"],
  },
];

const RULES_DEFAULT = "ورود از ساعت ۱۴\nخروج تا ساعت ۱۲\nپذیرش فقط خانواده\nحفظ آرامش عمومی";

async function main() {
  console.log("🌱 Seeding stays (insert-only)…");

  // ── مراجع واقعی ──
  const cities = await db.city.findMany({ select: { id: true, name: true } });
  const cityByName = new Map(cities.map((c) => [c.name, c.id]));
  const regions = await db.region.findMany({ where: { isActive: true }, select: { id: true, nameEn: true, name: true, lat: true, lng: true, geoStatus: true } });
  const regionByEn = new Map(regions.map((r) => [r.nameEn, r]));
  const amenities = await db.amenity.findMany({ select: { id: true, key: true } });
  const amenityByKey = new Map(amenities.map((a) => [a.key, a.id]));

  const hosts = await db.user.findMany({ where: { role: { in: ["OWNER", "AGENT"] }, isBlocked: false }, select: { id: true, fullName: true, phone: true } });
  if (!hosts.length) throw new Error("هیچ میزبانی برای اختصاص اقامتگاه‌ها یافت نشد؛ ابتدا seed اصلی را اجرا کنید.");
  const customer = await db.user.findFirst({ where: { phone: "09123456789" }, select: { id: true, fullName: true, phone: true } });
  if (!customer) throw new Error("کاربر دمو (09123456789) یافت نشد");

  // تصاویر واقعیِ آپلودشده در همین پروژه (بدون تولید فایل جدید)
  const images = [...new Set((await db.propertyImage.findMany({ select: { url: true }, take: 200 })).map((i) => i.url))];
  if (!images.length) throw new Error("تصویری در دیتابیس یافت نشد");
  console.log(`  ── ${images.length} تصویر واقعی موجود، ${regions.length} منطقه فعال`);

  let created = 0, skipped = 0;
  let hostCursor = 0;

  for (let i = 0; i < STAYS.length; i++) {
    const seed = STAYS[i];
    const region = regionByEn.get(seed.regionNameEn);
    const cityId = cityByName.get(seed.cityName);
    if (!cityId) {
      console.warn(`  ⚠️ skip «${seed.title}» — city missing (${seed.cityName})`);
      skipped++;
      continue;
    }
    const codeVal = "ST-" + String(i + 1).padStart(3, "0"); // deterministic → rerun-safe

    // slug به همان قرارداد buildSlug پروژه: type-region/city-code
    // (شاندیز در جدول Region محور سنتو نیست → بدون regionId، با مختصات واقعی شهر)
    const slugPlace = region?.nameEn ?? "shandiz";
    const base = `${seed.type.toLowerCase().replace("_", "-")}-${slugPlace}-${codeVal.toLowerCase()}`;
    let slug = base;
    for (let n = 2; n < 30; n++) {
      const clash = await db.property.findFirst({ where: { slug }, select: { id: true } });
      if (!clash) break;
      slug = `${base}-${n}`;
    }

    const existing = await db.property.findFirst({ where: { code: codeVal }, select: { id: true } });
    if (existing) { skipped++; console.log(`  ↷ «${seed.title}» از قبل موجود است (${codeVal})`); hostCursor++; continue; }

    const host = hosts[hostCursor++ % hosts.length];
    const [dLat, dLng] = seed.offset;
    const lat = (region?.lat ?? (seed.cityName === "شاندیز" ? 36.4446 : 36.5032)) + dLat;
    const lng = (region?.lng ?? (seed.cityName === "شاندیز" ? 59.3207 : 59.3975)) + dLng;

    const prop = await db.property.create({
      data: {
        code: codeVal,
        slug,
        hostId: host.id,
        title: seed.title,
        type: seed.type,
        transactionType: "STAY",
        description: seed.description,
        cityId,
        regionId: region?.id ?? null,
        address: `${region?.name ?? seed.cityName}، ${seed.cityName}، خراسان رضوی`,
        lat,
        lng,
        buildArea: seed.buildArea,
        landArea: seed.landArea ?? null,
        bedrooms: seed.bedrooms,
        bathrooms: seed.bathrooms,
        floors: 1,
        buildYear: 1403,
        documentStatus: "MALIKI",
        amenitiesExtra: "",
        salePrice: null,
        rahnAmount: null,
        rentAmount: seed.basePrice, // نمایش سازگار در بخش املاک («هر شب»)
        negotiable: false,
        paymentTerms: "پرداخت آنلاین از طریق درگاه ویلاسنتو",
        contactName: host.fullName,
        contactPhone: host.phone,
        contactPreference: "MESSAGE",
        capacity: seed.capacity,
        beds: seed.beds,
        basePrice: seed.basePrice,
        weekendPrice: seed.weekendPrice,
        cleaningFee: seed.cleaningFee,
        deposit: seed.deposit,
        minNights: 1,
        checkInTime: "14:00",
        checkOutTime: "12:00",
        rules: seed.rules || RULES_DEFAULT,
        cancelPolicy: seed.instant ? "FLEXIBLE" : "MODERATE",
        instantBooking: seed.instant,
        status: "PUBLISHED",
        publishedAt: new Date(),
        expiresAt: new Date(Date.now() + 365 * 86400000),
        isFeatured: !!seed.featured,
        featuredUntil: seed.featured ? new Date(Date.now() + 90 * 86400000) : null,
        ratingAvg: 0,
        reviewCount: 0,
        viewCount: Math.floor(Math.random() * 30),
      } as never,
    });

    // تصاویر (چرخش روی تصاویر واقعی موجود)
    const picks = Array.from({ length: Math.min(5, images.length) }, (_, k) => images[(i * 5 + k) % images.length]);
    await db.propertyImage.createMany({
      data: picks.map((url, idx) => ({ propertyId: prop.id, url, sort: idx })),
    });

    // امکانات واقعی
    const amenityIds = seed.amenities.map((k) => amenityByKey.get(k)).filter(Boolean) as string[];
    if (amenityIds.length) {
      await db.propertyAmenity.createMany({
        data: amenityIds.map((amenityId) => ({ propertyId: prop.id, amenityId })),
      });
    }

    // تقویم: برای دو اقامتگاه اول، چند روز مسدود (نمایش واقعی unavailable)
    if (i === 0 || i === 4) {
      const today = new Date();
      for (let dOff = 3; dOff <= 4; dOff++) {
        const dt = new Date(today);
        dt.setDate(dt.getDate() + dOff);
        const dateStr = dt.toISOString().slice(0, 10);
        await db.calendarDay.upsert({
          where: { propertyId_date: { propertyId: prop.id, date: dateStr } },
          create: { propertyId: prop.id, date: dateStr, isBlocked: true, note: "مسدود توسط میزبان" },
          update: {},
        });
      }
    }

    // یک رزرو CONFIRMED واقعی برای اقامتگاه شماره ۱ (نمایش Availability در جستجو)
    if (i === 1 && customer) {
      const today = new Date();
      const mkDate = (off: number) => {
        const d = new Date(today);
        d.setDate(d.getDate() + off);
        return d.toISOString().slice(0, 10);
      };
      const checkIn = mkDate(7), checkOut = mkDate(9);
      const nights = 2;
      const baseAmount = seed.basePrice * nights;
      const booking = await db.booking.create({
        data: {
          code: code("VLS"),
          propertyId: prop.id,
          userId: customer.id,
          checkIn, checkOut, nights,
          adults: 2, children: 0,
          guestName: customer.fullName ?? "سارا محمدی",
          guestPhone: customer.phone,
          baseAmount,
          cleaningFee: seed.cleaningFee,
          totalAmount: baseAmount + seed.cleaningFee,
          commissionRate: 0.12,
          commissionAmount: Math.round((baseAmount + seed.cleaningFee) * 0.12),
          hostPayout: Math.round((baseAmount + seed.cleaningFee) * 0.88),
          status: "CONFIRMED",
        },
      });
      await db.bookingEvent.create({
        data: { bookingId: booking.id, type: "CREATED", toStatus: "CONFIRMED", actorId: customer.id },
      });
      console.log(`  ── رزرو دمو ${booking.code} برای «${seed.title}» (${checkIn} → ${checkOut})`);
    }

    created++;
    console.log(`  ✅ «${seed.title}» — ${slug}`);
  }

  console.log(`🎉 done: ${created} stays created, ${skipped} skipped`);
  await db.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
