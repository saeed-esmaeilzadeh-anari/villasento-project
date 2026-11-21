/**
 * ثابت‌های سمت کلاینت برای بخش اقامتگاه‌ها (فارسی، بدون وابستگی سرور)
 */

export const STAY_TYPES_FA: Record<string, string> = {
  VILLA: "ویلا",
  GARDEN_VILLA: "باغ‌ویلا",
  GARDEN: "باغ",
  HOUSE: "خانه ویلایی",
  APARTMENT: "آپارتمان",
};

export const CANCEL_POLICY_FA: Record<string, string> = {
  FLEXIBLE: "منعطف — لغو رایگان تا ۲۴ ساعت قبل از ورود",
  MODERATE: "متوسط — لغو رایگان تا ۵ روز قبل از ورود",
  STRICT: "سخت‌گیرانه — لغو با کسر ۵۰٪ تا ۷ روز قبل از ورود",
};

/** آیکون‌های امکانات (Amenity.icon → lucide) — پیش‌فرض امن Check */
export const AMENITY_ICON_COMPONENTS: Record<string, string> = {
  pool: "Waves",
  jacuzzi: "Droplets",
  parking: "CarFront",
  garden: "TreePine",
  bbq: "Flame",
  security: "ShieldCheck",
  furnished: "Armchair",
  elevator: "ArrowUpDown",
  warehouse: "Warehouse",
  balcony: "PanelTop",
  sport: "Dumbbell",
  kids: "Baby",
  central_ac: "AirVent",
  heating: "Flame",
  well: "Droplet",
  wall: "Fence",
};
