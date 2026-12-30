"use client";

import type { PropertyVideo } from "@/lib/propertyVideos";

/** Tiny typed fetch wrapper — same-origin, JSON, unified error surface */

export class ApiClientError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body != null ? { "Content-Type": "application/json" } : undefined,
    body: body != null ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok) {
    const msg =
      (data as { error?: string } | null)?.error ??
      (res.status === 401 ? "برای این عملیات باید وارد حساب شوید" :
       res.status === 403 ? "شما به این عملیات دسترسی ندارید" :
       res.status === 429 ? "تعداد درخواست‌ها بیش از حد مجاز است؛ کمی بعد تلاش کنید" :
       "خطای ارتباط با سرور");
    throw new ApiClientError(msg, res.status);
  }
  return data as T;
}

export const api = {
  get: <T,>(url: string) => request<T>("GET", url),
  post: <T,>(url: string, body?: unknown) => request<T>("POST", url, body),
  patch: <T,>(url: string, body?: unknown) => request<T>("PATCH", url, body),
  put: <T,>(url: string, body?: unknown) => request<T>("PUT", url, body),
  del: <T,>(url: string) => request<T>("DELETE", url),
};

/** Shared XHR uploader. Do not set Content-Type manually: the browser must add
 * the multipart boundary. Includes useful errors for proxy/body-size failures. */
function sendUpload<T>(
  file: File,
  folder: string,
  onProgress: ((pct: number) => void) | undefined,
  fallbackMessage: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("folder", folder);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload", true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.timeout = 6 * 60 * 1000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      let data: { error?: string; requestId?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText) as { error?: string; requestId?: string };
      } catch {
        // cPanel / Apache may return a plain-text or HTML 413/5xx response.
      }

      if (xhr.status >= 200 && xhr.status < 300 && data) {
        resolve(data as T);
        return;
      }

      const message =
        data?.error ??
        (xhr.status === 413
          ? "حجم فایل از محدودیت سرور یا هاست بیشتر است. حجم کمتری انتخاب کنید."
          : xhr.status === 401
            ? "نشست کاربری منقضی شده است؛ دوباره وارد حساب شوید."
            : xhr.status === 403
              ? "اجازه بارگذاری این فایل وجود ندارد."
              : xhr.status === 429
                ? "تعداد بارگذاری‌ها بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید."
                : xhr.status >= 500
                  ? `خطای سرور هنگام آپلود (HTTP ${xhr.status})${data?.requestId ? ` — کد پیگیری: ${data.requestId}` : "؛ گزارش خطای برنامه/هاست را با زمان درخواست بررسی کنید."}`
                  : fallbackMessage);
      reject(new ApiClientError(message, xhr.status));
    };

    xhr.onerror = () => reject(new ApiClientError("ارتباط با سرور هنگام بارگذاری قطع شد.", 0));
    xhr.ontimeout = () => reject(new ApiClientError("بارگذاری بیش از زمان مجاز طول کشید؛ اتصال اینترنت را بررسی و دوباره تلاش کنید.", 408));
    xhr.onabort = () => reject(new ApiClientError("بارگذاری توسط مرورگر متوقف شد.", 0));
    xhr.send(form);
  });
}

/** Upload video with progress callback. Server validates MP4/WebM magic bytes. */
export function uploadVideo(
  file: File,
  onProgress?: (pct: number) => void,
  folder = "videos",
): Promise<{ url: string; size: number; kind: string }> {
  return sendUpload(file, folder, onProgress, "خطا در بارگذاری ویدیو");
}

/** Delete an uploaded media file (server checks ownership). */
export function deleteUpload(url: string): Promise<{ ok: boolean }> {
  return api.del(`/api/upload?url=${encodeURIComponent(url)}`);
}

/** Upload one image with progress callback. */
export function uploadImage(
  file: File,
  onProgress?: (pct: number) => void,
  folder = "listings",
): Promise<{ url: string; width: number; height: number; size?: number }> {
  return sendUpload(file, folder, onProgress, "خطا در بارگذاری تصویر");
}

// ── Shared types (mirror server payloads) ──
export type Me = {
  id: string; phone: string; fullName: string | null; email: string | null;
  role: "SUPER_ADMIN" | "ADMIN" | "AGENT" | "OWNER" | "CUSTOMER" | "HOST";
  isHostVerified: boolean; isBlocked: boolean;
  avatarUrl: string | null; nationalId: string | null;
  hasPassword: boolean;
  mustChangePassword?: boolean;
} | null;

export type AmenityT = { id?: string; key: string; name: string; icon: string };

export type PropertyCardT = {
  id: string; code: string; slug?: string | null; title: string;
  type: string; typeLabel: string;
  transactionType: string; ttLabel: string;
  city: string | null; province: string | null; area: string | null;
  /** Region system (hierarchical, source of truth) */
  region: { id: string; name: string; nameEn: string; type: string; geoStatus: string; lat?: number | null; lng?: number | null } | null;
  regionSlug: string | null;
  locationLabel: string;
  landArea: number | null; buildArea: number | null;
  bedrooms: number; bathrooms: number; buildYear: number | null;
  documentStatus: string; docLabel: string;
  salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
  negotiable: boolean; isFeatured: boolean; viewCount: number;
  /** Dates arrive as ISO strings over the API and as Date objects from SSR initial data */
  publishedAt: string | Date | null; updatedAt: string | Date | null; createdAt: string | Date | null;
  image: string | null; imageCount: number;
  amenities: AmenityT[];
  lat: number | null; lng: number | null;
  ownerName: string | null; verified: boolean;
  contactPreference?: string;
  address?: string;
};

export type OwnerT = {
  kind: "AGENT" | "OWNER";
  id: string; name: string; phone: string; verified: boolean;
  agency: string | null; bio: string | null; photo: string | null; since: string;
};

export type TrustBadgeT = {
  kind: string;
  label: string;
  verified: boolean;
  status: string | null;
  verifiedAt: string | Date | null;
  expiresAt: string | Date | null;
  expired: boolean;
};

export type PropertyDetailT = PropertyCardT & {
  description: string;
  floors: number;
  paymentTerms: string | null;
  amenitiesExtra: string[];
  videoUrl: string | null;
  videoPosterUrl?: string | null; videos?: PropertyVideo[]; tourUrl: string | null;
  status: string; rejectionReason: string | null; expiresAt: string | Date | null;
  allAmenities: AmenityT[];
  images: string[];
  /** Per-image Persian alt texts (AI Growth Engine); optional for older cached payloads. */
  imageAlts?: string[];
  /** Approximate user-drawn boundary (GeoJSON Polygon JSON) — display-only sketch, never cadastral. */
  boundaryGeoJson?: string | null;
  /** Server-computed geodesic area (m²) of the boundary at save time. */
  boundaryAreaM2?: number | null;
  /** Present only for ADMIN/SUPER_ADMIN edit sessions; never exposed to public visitors. */
  adminEditableContactName?: string | null;
  adminEditableContactPhone?: string | null;
  owner: OwnerT;
  similar: {
    id: string; slug?: string | null; code: string; title: string; type: string; transactionType: string;
    city: string; salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
    bedrooms: number; landArea: number | null; buildArea: number | null;
    image: string | null;
  }[];
  favorited: boolean;
  hostId: string; agentId: string | null;
  /** Trust & verification badges (real rows only; expired reported as expired). */
  trust?: TrustBadgeT[];
};

export type SearchResponseT = {
  items: PropertyCardT[];
  total: number; page: number; pageSize: number; totalPages: number;
  pins: { id: string; lat: number | null; lng: number | null }[];
};

export type Lookups = {
  uploadLimits?: { imageMaxMB: number; videoMaxMB: number };
  provinces: { id: string; name: string; cities: { id: string; name: string; areas?: { id: string; name: string }[] }[] }[];
  amenities: AmenityT[];
  types: { key: string; name: string }[];
  transactionTypes: { key: string; name: string }[];
  documentStatus: { key: string; name: string }[];
  listingStatus: { key: string; name: string }[];
  contactPrefs: { key: string; name: string }[];
};

// ── Region system (hierarchical geographic scopes) ──
export type RegionNodeT = {
  id: string; name: string; nameEn: string; altNames: string; type: string; typeLabel: string;
  parentId: string | null; provinceId: string | null;
  lat: number | null; lng: number | null; geoStatus: string;
  isActive: boolean; isFeatured: boolean; sort: number; description: string;
  legacyCityId: string | null; legacyAreaId: string | null;
  count: number; totalCount: number;
  path: string;
  children: RegionNodeT[];
};

export type RegionsTree = {
  tree: RegionNodeT[];
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null;
  total: number;
};

export type VisitT = {
  id: string; code: string;
  property: { id: string; title: string; code: string; image: string | null };
  name: string; phone: string; note: string | null;
  preferredAt: string | null; status: string; statusLabel: string;
  assignedTo?: { id: string; name: string } | string | null;
  adminNote?: string | null;
  createdAt: string;
  events?: { type: string; toStatus: string | null; message: string | null; createdAt: string }[];
};

// ── Stays (bookable accommodations — Jabama-style search & booking) ──
export type StayNightT = { date: string; price: number; isWeekend: boolean; custom: boolean };

export type StayTotalsT = {
  nights: number;
  nightly: StayNightT[];
  baseAmount: number;
  cleaningFee: number;
  deposit: number;
  totalAmount: number;
};

export type StayCardT = {
  id: string; code: string; slug: string | null; title: string;
  type: string; typeLabel: string;
  city: string | null; province: string | null; area: string | null;
  region: { id: string; name: string; nameEn: string; type: string; geoStatus: string } | null;
  locationLabel: string; address: string;
  lat: number | null; lng: number | null;
  basePrice: number; weekendPrice: number; cleaningFee: number; deposit: number;
  bedrooms: number; bathrooms: number; capacity: number; beds: number; minNights: number;
  instantBooking: boolean; ratingAvg: number; reviewCount: number; viewCount: number;
  isFeatured: boolean;
  image: string | null; imageCount: number;
  amenities: { key: string; name: string; icon: string }[];
  stay?: StayTotalsT | null;
};

export type StaySearchResponseT = {
  items: StayCardT[];
  total: number; page: number; pageSize: number; totalPages: number;
  checkIn: string | null; checkOut: string | null;
  pins: { id: string; lat: number; lng: number; title: string; price: number; image: string | null; ratingAvg: number; slug?: string | null; bedrooms?: number; buildArea?: number | null; capacity?: number; reviewCount?: number }[];
};

export type StayDetailT = {
  id: string; code: string; slug: string | null; title: string;
  type: string; typeLabel: string;
  description: string; address: string; lat: number | null; lng: number | null;
  city: string | null; province: string | null; area: string | null;
  region: { id: string; name: string; nameEn: string; type: string; geoStatus: string } | null;
  locationLabel: string;
  buildArea: number | null; landArea: number | null;
  bedrooms: number; bathrooms: number; capacity: number; beds: number; floors: number;
  basePrice: number; weekendPrice: number; cleaningFee: number; deposit: number; minNights: number;
  checkInTime: string; checkOutTime: string;
  rules: string; rulesList: string[]; cancelPolicy: string; cancelPolicyLabel: string;
  instantBooking: boolean; ratingAvg: number; reviewCount: number; viewCount: number; isFeatured: boolean;
  images: string[];
  videos?: PropertyVideo[];
  amenities: { key: string; name: string; icon: string }[];
  host: { id: string; name: string; photo: string | null; verified: boolean; since: string } | null;
  reviews: { id: string; rating: number; cleanliness: number; accuracy: number; location: number; comment: string; hostReply: string | null; createdAt: string; userName: string }[];
  ratingBreakdown: { cleanliness: number; accuracy: number; location: number };
  favorited: boolean;
  /** تعداد واقعی رزروهای تأییدشده/تکمیل‌شده — خط «N رزرو موفق» سبک ججیگا */
  bookingsCount?: number;
  /** سایر اقامتگاه‌های همین میزبان (سبک ججیگا) — ردیف‌های واقعی */
  hostStays?: {
    id: string; slug: string | null; title: string; basePrice: number; image: string | null;
    bedrooms: number; buildArea: number | null; capacity: number; beds: number;
    ratingAvg: number; reviewCount: number; instantBooking: boolean;
  }[];
  similar: {
    id: string; slug: string | null; title: string; typeLabel: string; locationLabel: string;
    basePrice: number; ratingAvg: number; reviewCount: number; image: string | null; instantBooking: boolean;
    bedrooms?: number; buildArea?: number | null; capacity?: number;
  }[];
};

export type StayAvailabilityT = {
  propertyId: string; from: string; to: string; minNights: number;
  nights: { date: string; price: number; isBlocked: boolean; isBooked: boolean; isPast: boolean }[];
};

export type StaysResponseT = StaySearchResponseT;
