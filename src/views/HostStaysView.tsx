"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, uploadImage, uploadVideo, deleteUpload, type Lookups, type RegionsTree, type RegionNodeT } from "@/lib/api";
import { useAuth } from "@/lib/store";
import { MAX_PROPERTY_VIDEOS, type PropertyVideo } from "@/lib/propertyVideos";
import { RegionCombobox, type RegionOption } from "@/components/site/RegionCombobox";
import { CurrencyInput } from "@/components/site/CurrencyInput";
import { PersianTimePicker } from "@/components/site/PersianTimePicker";
import { JalaliDatePicker } from "@/components/site/JalaliDatePicker";
import { MapView } from "@/components/site/MapView";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { faNum, faDate, money, addDaysStr, todayStr } from "@/lib/fa";
import { toast } from "sonner";
import {
  Building2, CalendarDays, ClipboardList, Plus, Pencil,
  Loader2, RefreshCw, MapPin, Clock, CheckCircle2, AlertCircle,
  ImagePlus, Save, X, ShieldCheck, CalendarCheck, Ban, ArrowUp, ArrowDown, Video,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { navigate } from "@/lib/router";

type HostStay = {
  id: string; code: string; slug: string | null; title: string; description: string;
  type: string; status: string; cityId: string | null; city: string | null; province: string | null;
  regionId: string | null; regionName: string | null;
  regionInfo: { id: string; name: string; nameEn: string; type: string; lat: number | null; lng: number | null; geoStatus: string; legacyCityId: string | null } | null;
  address: string; lat: number | null; lng: number | null;
  buildArea: number | null; landArea: number | null; bedrooms: number; bathrooms: number; floors: number;
  capacity: number; beds: number; basePrice: number; weekendPrice: number; cleaningFee: number; deposit: number;
  minNights: number; checkInTime: string; checkOutTime: string; rules: string; cancelPolicy: string;
  instantBooking: boolean; images: string[]; videos: PropertyVideo[]; amenities: { key: string; name: string; icon: string }[];
  bookingCount: number; createdAt: string; updatedAt: string;
};

type StayForm = {
  title: string; description: string; type: string; provinceId: string; provinceRegionId: string; cityRegionId: string; cityId: string; regionId: string; regionName: string; regionOption: RegionOption | null;
  address: string; lat: string; lng: string; buildArea: string; landArea: string;
  bedrooms: string; bathrooms: string; floors: string; capacity: string; beds: string;
  basePrice: string; weekendPrice: string; cleaningFee: string; deposit: string; minNights: string;
  checkInTime: string; checkOutTime: string; rules: string; cancelPolicy: string;
  instantBooking: boolean; images: string[]; videos: PropertyVideo[]; amenityKeys: string[];
};

type EarningsT = {
  staysCount: number; confirmedBookings: number; pendingBookings: number;
  nightsSold: number; grossTotal: number; commissionTotal: number; payoutTotal: number;
  occupancyPct90d: number; monthly: { month: string; payout: number; bookings: number }[];
};

type StayBooking = {
  id: string; code: string; checkIn: string; checkOut: string; nights: number; adults: number; children: number;
  guestName: string; guestPhone: string; baseAmount: number; cleaningFee: number; totalAmount: number;
  status: string; createdAt: string; property: { id: string; title: string; slug: string | null };
};

const EMPTY: StayForm = {
  title: "", description: "", type: "VILLA", provinceId: "", provinceRegionId: "", cityRegionId: "", cityId: "", regionId: "", regionName: "", regionOption: null,
  address: "", lat: "", lng: "", buildArea: "", landArea: "",
  bedrooms: "2", bathrooms: "1", floors: "1", capacity: "4", beds: "3",
  basePrice: "", weekendPrice: "", cleaningFee: "0", deposit: "0", minNights: "1",
  checkInTime: "14:00", checkOutTime: "12:00", rules: "", cancelPolicy: "MODERATE",
  instantBooking: false, images: [], videos: [], amenityKeys: [],
};

const HOST_STAY_DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function normalizeGeoName(value: string) {
  return value
    .replace(/^استان\s*/, "")
    .replace(/^شهرستان\s*/, "")
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa");
}
type HostStayDraftSnapshot = {
  version: 1;
  savedAt: number;
  step: number;
  form: StayForm;
  newlyUploadedImageUrls: string[];
  newlyUploadedVideoUrls: string[];
};

function hostStayDraftKey(userId: string, stayId: string | null) {
  return `villasento:host-stay-draft:v1:${userId}:${stayId ?? "new"}`;
}

function readHostStayDraft(userId: string, stayId: string | null): HostStayDraftSnapshot | null {
  const key = hostStayDraftKey(userId, stayId);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<HostStayDraftSnapshot>;
    if (
      saved.version !== 1 ||
      typeof saved.savedAt !== "number" ||
      !saved.form ||
      typeof saved.form !== "object" ||
      Date.now() - saved.savedAt > HOST_STAY_DRAFT_TTL_MS ||
      !Array.isArray(saved.form.images) ||
      !Array.isArray(saved.form.videos)
    ) {
      window.localStorage.removeItem(key);
      const urls = [...new Set([
        ...(Array.isArray(saved.form?.images) ? saved.form.images : []),
        ...(Array.isArray(saved.form?.videos) ? saved.form.videos.flatMap((video) => [
          typeof video?.url === "string" ? video.url : "",
          typeof video?.posterUrl === "string" ? video.posterUrl : "",
        ]) : []),
        ...(Array.isArray(saved.newlyUploadedImageUrls) ? saved.newlyUploadedImageUrls : []),
        ...(Array.isArray(saved.newlyUploadedVideoUrls) ? saved.newlyUploadedVideoUrls : []),
      ].filter((url): url is string => typeof url === "string" && url.startsWith("/api/files/"))) ];
      if (urls.length) void Promise.allSettled(urls.map((url) => deleteUpload(url)));
      return null;
    }
    const localFiles = (value: unknown) =>
      Array.isArray(value) ? value.filter((url): url is string => typeof url === "string" && url.startsWith("/api/files/")) : [];
    return {
      version: 1,
      savedAt: saved.savedAt,
      step: Number.isInteger(saved.step) ? Math.max(0, Math.min(5, saved.step as number)) : 0,
      form: {
        ...EMPTY,
        ...saved.form,
        images: saved.form.images.filter((url): url is string => typeof url === "string"),
        videos: saved.form.videos,
        amenityKeys: Array.isArray(saved.form.amenityKeys) ? saved.form.amenityKeys : [],
      },
      newlyUploadedImageUrls: localFiles(saved.newlyUploadedImageUrls),
      newlyUploadedVideoUrls: localFiles(saved.newlyUploadedVideoUrls),
    };
  } catch {
    return null;
  }
}

const STAY_TYPES: Record<string, string> = {
  VILLA: "ویلا", GARDEN_VILLA: "باغ‌ویلا", GARDEN: "باغ", HOUSE: "خانه ویلایی", APARTMENT: "آپارتمان",
};
const STATUS_LABELS: Record<string, string> = {
  DRAFT: "پیش‌نویس", PENDING: "در انتظار بررسی", APPROVED: "تأییدشده", PUBLISHED: "منتشرشده",
  REJECTED: "ردشده", EXPIRED: "منقضی‌شده", ARCHIVED: "بایگانی",
};
const BOOKING_LABELS: Record<string, string> = {
  PENDING_PAYMENT: "در انتظار پرداخت", PENDING_APPROVAL: "در انتظار تأیید میزبان",
  CONFIRMED: "تأییدشده", COMPLETED: "تکمیل‌شده", REJECTED: "ردشده", CANCELLED: "لغوشده", EXPIRED: "منقضی",
};

function fromStay(p: HostStay): StayForm {
  return {
    title: p.title, description: p.description, type: p.type, provinceId: "", provinceRegionId: "", cityRegionId: "", cityId: p.cityId ?? "",
    regionId: p.regionId ?? "", regionName: p.regionName ?? "",
    regionOption: p.regionInfo ? {
      ...p.regionInfo,
      typeLabel: ({ PROVINCE: "استان", COUNTY: "شهرستان", DISTRICT: "بخش", DEHESTAN: "دهستان", CITY: "شهر", ROAD: "محور / جاده", VILLAGE: "روستا", AREA: "محدوده / محله / ناحیه شهری" } as Record<string, string>)[p.regionInfo.type] ?? p.regionInfo.type,
      path: p.regionInfo.name,
    } : null,
    address: p.address,
    lat: p.lat == null ? "" : String(p.lat), lng: p.lng == null ? "" : String(p.lng),
    buildArea: p.buildArea == null ? "" : String(p.buildArea), landArea: p.landArea == null ? "" : String(p.landArea),
    bedrooms: String(p.bedrooms), bathrooms: String(p.bathrooms), floors: String(p.floors),
    capacity: String(p.capacity), beds: String(p.beds), basePrice: String(p.basePrice),
    weekendPrice: String(p.weekendPrice), cleaningFee: String(p.cleaningFee), deposit: String(p.deposit),
    minNights: String(p.minNights), checkInTime: p.checkInTime, checkOutTime: p.checkOutTime,
    rules: p.rules, cancelPolicy: p.cancelPolicy, instantBooking: p.instantBooking,
    images: [...p.images], videos: [...(p.videos ?? [])], amenityKeys: p.amenities.map((a) => a.key),
  };
}

function optionalNumber(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-xs font-bold">{label}</span>
      {children}
      {hint && <span className="block text-[10px] leading-5 text-muted-foreground">{hint}</span>}
    </label>
  );
}

function StatusChip({ status }: { status: string }) {
  const published = status === "PUBLISHED";
  const rejected = status === "REJECTED";
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold",
      published && "border-emerald-200 bg-emerald-50 text-emerald-700",
      rejected && "border-red-200 bg-red-50 text-red-700",
      !published && !rejected && "border-amber-200 bg-amber-50 text-amber-800",
    )}>
      {published ? <CheckCircle2 className="h-3 w-3" /> : rejected ? <AlertCircle className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function HostStaysView() {
  const { me, loading, openAuth } = useAuth();
  const qc = useQueryClient();
  const earnings = useQuery({
    queryKey: ["host-earnings"],
    queryFn: () => api.get<EarningsT>("/api/host/stays/earnings"),
    enabled: !!me,
  });

  const [tab, setTab] = useState<"stays" | "calendar" | "bookings">(() => {
    if (typeof window === "undefined") return "stays";
    return new URLSearchParams(window.location.search).get("tab") === "bookings" ? "bookings" : "stays";
  });
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adminEditing, setAdminEditing] = useState(false);
  const [openingEdit, setOpeningEdit] = useState(false);
  const [editingOriginalStay, setEditingOriginalStay] = useState<HostStay | null>(null);
  // This value only drives a post-hydration effect; it is not rendered.
  const [adminEditId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("adminEdit"),
  );
  const adminEditHandledRef = useRef<string | null>(null);
  const adminEditHandlerRef = useRef<(stayOrId: HostStay | string, asAdmin?: boolean) => Promise<void>>(async () => {});
  const [form, setForm] = useState<StayForm>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [newlyUploadedImageUrls, setNewlyUploadedImageUrls] = useState<string[]>([]);
  const [newlyUploadedVideoUrls, setNewlyUploadedVideoUrls] = useState<string[]>([]);
  const [activeStayId, setActiveStayId] = useState("");
  const [calendarDate, setCalendarDate] = useState(todayStr());
  const [calendarTo, setCalendarTo] = useState(todayStr());
  const [calendarPrice, setCalendarPrice] = useState("");
  const [calendarBlocked, setCalendarBlocked] = useState(false);
  const [calendarNote, setCalendarNote] = useState("");
  const [calendarSaving, setCalendarSaving] = useState(false);
  const [bookingStatus, setBookingStatus] = useState("ALL");
  const [stayStep, setStayStep] = useState(0);
  const [stayStepError, setStayStepError] = useState("");
  const [draftSaved, setDraftSaved] = useState(false);
  const restoredLocationForStayRef = useRef<string | null>(null);
  const hostDraftKey = me?.id ? hostStayDraftKey(me.id, editingId) : null;

  const staysQuery = useQuery({
    queryKey: ["host-stays", me?.id],
    queryFn: () => api.get<{ items: HostStay[]; total: number }>("/api/host/stays"),
    enabled: !!me,
    retry: 1,
  });
  const lookupsQuery = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });

  const regionsTreeQuery = useQuery({
    queryKey: ["regions-tree"],
    queryFn: () => api.get<RegionsTree>("/api/regions"),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
  const bookingsQuery = useQuery({
    queryKey: ["host-stay-bookings", me?.id, bookingStatus],
    queryFn: () => api.get<{ items: StayBooking[]; total: number }>(`/api/host/stays/bookings?status=${bookingStatus}`),
    enabled: !!me && tab === "bookings",
    retry: 1,
  });

  const provinceOptions = lookupsQuery.data?.provinces ?? [];
  const flatRegions = useMemo(() => {
    const flat: RegionNodeT[] = [];
    const walk = (nodes: RegionNodeT[]) => nodes.forEach((node) => { flat.push(node); walk(node.children); });
    walk(regionsTreeQuery.data?.tree ?? []);
    return flat;
  }, [regionsTreeQuery.data]);
  const provinceRegionOptions = flatRegions.filter((region) => region.type === "PROVINCE");
  const selectedProvinceRegion = provinceRegionOptions.find((region) => region.id === form.provinceRegionId) ?? null;
  const cityRegionNode = flatRegions.find((region) => region.id === form.cityRegionId && region.type === "CITY") ?? null;
  const legacyCity = provinceOptions.flatMap((province) => province.cities.map((city) => ({ ...city, provinceName: province.name }))).find((city) => city.id === form.cityId) ?? null;
  const cityRegionOption: RegionOption | null = cityRegionNode ? {
    id: cityRegionNode.id,
    name: cityRegionNode.name,
    nameEn: cityRegionNode.nameEn,
    typeLabel: cityRegionNode.typeLabel,
    path: cityRegionNode.path,
    lat: cityRegionNode.lat,
    lng: cityRegionNode.lng,
    geoStatus: cityRegionNode.geoStatus,
    legacyCityId: cityRegionNode.legacyCityId,
  } : null;
  const stays = staysQuery.data?.items ?? [];
  const activeStay = stays.find((stay) => stay.id === activeStayId) ?? stays[0] ?? null;
  const selectedLat = optionalNumber(form.lat);
  const selectedLng = optionalNumber(form.lng);
  const hasSelectedCoordinates = selectedLat != null && selectedLng != null;

  const calendarQuery = useQuery({
    queryKey: ["host-stay-calendar", activeStay?.id, calendarDate],
    queryFn: () => api.get<{ days: { id: string; date: string; price: number | null; isBlocked: boolean; note: string | null }[] }>(
      `/api/host/stays/${activeStay!.id}/calendar?from=${calendarDate}&to=${addDaysStr(calendarDate, 90)}`,
    ),
    enabled: !!me && tab === "calendar" && !!activeStay,
    retry: 1,
  });

  useEffect(() => {
    if (!loading && !me) openAuth("برای مدیریت اقامتگاه‌ها ابتدا وارد حساب کاربری شوید");
  }, [loading, me, openAuth]);


  useEffect(() => {
    if (!activeStayId && stays[0]) setActiveStayId(stays[0].id);
  }, [activeStayId, stays]);

  useEffect(() => {
    if (!formOpen || !editingId || !lookupsQuery.data || !regionsTreeQuery.data ||
      restoredLocationForStayRef.current === editingId) return;
    if (form.provinceId && form.provinceRegionId && form.cityRegionId) {
      restoredLocationForStayRef.current = editingId;
      return;
    }
    const stay = stays.find((item) => item.id === editingId);
    if (!stay) return;
    const legacyCityRegion = flatRegions.find((region) => region.type === "CITY" && stay.cityId && region.legacyCityId === stay.cityId);
    const stayRegion = flatRegions.find((region) => region.id === stay.regionInfo?.id);
    const regionPath: RegionNodeT[] = [];
    let cursor: RegionNodeT | undefined = stayRegion;
    while (cursor && regionPath.length < 12) {
      regionPath.push(cursor);
      cursor = cursor.parentId ? flatRegions.find((region) => region.id === cursor!.parentId) : undefined;
    }
    const selectedCityRegion = regionPath.find((region) => region.type === "CITY") ?? legacyCityRegion;
    const pathProvince = regionPath.find((region) => region.type === "PROVINCE");
    const provinceName = stay.province || pathProvince?.name || "";
    const legacyProvince = provinceOptions.find((province) => normalizeGeoName(province.name) === normalizeGeoName(provinceName));
    const regionProvince = flatRegions.find((region) =>
      region.type === "PROVINCE" && normalizeGeoName(region.name) === normalizeGeoName(provinceName)
    ) ?? pathProvince;
    setForm((current) => ({
      ...current,
      provinceId: current.provinceId || legacyProvince?.id || "",
      provinceRegionId: current.provinceRegionId || regionProvince?.id || "",
      cityRegionId: current.cityRegionId || selectedCityRegion?.id || "",
      cityId: current.cityId || selectedCityRegion?.legacyCityId || stay.cityId || "",
    }));
    restoredLocationForStayRef.current = editingId;
  }, [formOpen, editingId, lookupsQuery.data, regionsTreeQuery.data, stays, provinceOptions, flatRegions]);

  const persistHostStayDraft = useCallback(() => {
    if (!me?.id || adminEditing) return;
    try {
      window.localStorage.setItem(
        hostStayDraftKey(me.id, editingId),
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          step: stayStep,
          form,
          newlyUploadedImageUrls,
          newlyUploadedVideoUrls,
        } satisfies HostStayDraftSnapshot),
      );
      setDraftSaved(true);
    } catch {
      setDraftSaved(false);
    }
  }, [me, editingId, stayStep, form, newlyUploadedImageUrls, newlyUploadedVideoUrls, adminEditing]);

  useEffect(() => {
    if (!formOpen || !hostDraftKey || adminEditing) return;
    const timeout = window.setTimeout(persistHostStayDraft, 300);
    window.addEventListener("pagehide", persistHostStayDraft);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", persistHostStayDraft);
    };
  }, [formOpen, hostDraftKey, persistHostStayDraft, adminEditing]);

  const set = <K extends keyof StayForm>(key: K, value: StayForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setStayStepError("");
  };

  const openCreate = () => {
    restoredLocationForStayRef.current = null;
    setAdminEditing(false);
    setEditingOriginalStay(null);
    const draft = me?.id ? readHostStayDraft(me.id, null) : null;
    setStayStep(draft?.step ?? 0);
    setStayStepError("");
    setEditingId(null);
    setNewlyUploadedImageUrls(draft?.newlyUploadedImageUrls ?? []);
    setNewlyUploadedVideoUrls(draft?.newlyUploadedVideoUrls ?? []);
    setForm(draft?.form ?? { ...EMPTY, images: [], videos: [], amenityKeys: [] });
    setDraftSaved(Boolean(draft));
    setFormOpen(true);
    setTab("stays");
    if (draft) toast.success("پیش‌نویس قبلی بازیابی شد؛ می‌توانید ثبت را ادامه دهید");
  };

  const openEdit = async (stayOrId: HostStay | string, asAdmin = false) => {
    const stayId = typeof stayOrId === "string" ? stayOrId : stayOrId.id;
    if (!me?.id) {
      toast.error("برای ویرایش اقامتگاه ابتدا وارد حساب شوید");
      return;
    }
    if (asAdmin && me.role !== "ADMIN" && me.role !== "SUPER_ADMIN") {
      toast.error("اجازه ویرایش مدیریتی اقامتگاه را ندارید");
      return;
    }

    setOpeningEdit(true);
    try {
      // Always load the latest persisted record; the list query may be stale.
      const stay = await api.get<HostStay>(
        asAdmin ? `/api/admin/stays/${encodeURIComponent(stayId)}` : `/api/host/stays/${encodeURIComponent(stayId)}`,
      );
      const draft = !asAdmin ? readHostStayDraft(me.id, stay.id) : null;
      const restoreDraft = Boolean(draft && window.confirm(
        "برای این اقامتگاه یک پیش‌نویس ذخیره‌نشده وجود دارد. ادامه ویرایش از پیش‌نویس؟\nتأیید: ادامه پیش‌نویس؛ انصراف: بارگذاری آخرین اطلاعات ذخیره‌شده.",
      ));

      if (draft && !restoreDraft) {
        try { window.localStorage.removeItem(hostStayDraftKey(me.id, stay.id)); } catch { /* storage is optional */ }
        const unusedDraftUploads = [...new Set([
          ...draft.newlyUploadedImageUrls,
          ...draft.newlyUploadedVideoUrls,
        ])];
        if (unusedDraftUploads.length) {
          await Promise.allSettled(unusedDraftUploads.map((url) => deleteUpload(url)));
        }
      }

      // Resolve hierarchical location selections from the fresh record and fresh lookups.
      const [lookupData, regionData] = await Promise.all([
        lookupsQuery.data ? Promise.resolve(lookupsQuery.data) : lookupsQuery.refetch().then((result) => result.data),
        regionsTreeQuery.data ? Promise.resolve(regionsTreeQuery.data) : regionsTreeQuery.refetch().then((result) => result.data),
      ]);
      const provinces = lookupData?.provinces ?? [];
      const allRegions: RegionNodeT[] = [];
      const walkRegions = (nodes: RegionNodeT[]) => nodes.forEach((node) => { allRegions.push(node); walkRegions(node.children); });
      walkRegions(regionData?.tree ?? []);

      const selectedRegionNode = allRegions.find((region) => region.id === stay.regionInfo?.id) ?? null;
      const selectedRegionPath: RegionNodeT[] = [];
      let selectedPathNode: RegionNodeT | null = selectedRegionNode;
      while (selectedPathNode && selectedRegionPath.length < 12) {
        selectedRegionPath.push(selectedPathNode);
        selectedPathNode = selectedPathNode.parentId ? allRegions.find((region) => region.id === selectedPathNode!.parentId) ?? null : null;
      }
      const selectedCityRegion = selectedRegionPath.find((region) => region.type === "CITY")
        ?? allRegions.find((region) => region.type === "CITY" && stay.cityId && region.legacyCityId === stay.cityId)
        ?? null;
      const pathProvince = selectedRegionPath.find((region) => region.type === "PROVINCE");
      const provinceName = stay.province || pathProvince?.name || "";
      const legacyProvince = provinces.find((province) => normalizeGeoName(province.name) === normalizeGeoName(provinceName));
      const regionProvince = allRegions.find((region) =>
        region.type === "PROVINCE" && normalizeGeoName(region.name) === normalizeGeoName(provinceName)
      ) ?? pathProvince;

      restoredLocationForStayRef.current = stay.id;
      setAdminEditing(asAdmin);
      setEditingOriginalStay(stay);
      setStayStep(restoreDraft ? draft!.step : 0);
      setStayStepError("");
      setEditingId(stay.id);
      setActiveStayId(stay.id);
      setNewlyUploadedImageUrls(restoreDraft ? draft!.newlyUploadedImageUrls : []);
      setNewlyUploadedVideoUrls(restoreDraft ? draft!.newlyUploadedVideoUrls : []);
      setForm(restoreDraft ? draft!.form : {
        ...fromStay(stay),
        provinceId: legacyProvince?.id ?? "",
        provinceRegionId: regionProvince?.id ?? "",
        cityRegionId: selectedCityRegion?.id ?? "",
        cityId: selectedCityRegion?.legacyCityId ?? stay.cityId ?? "",
      });
      setDraftSaved(restoreDraft);
      setFormOpen(true);
      setTab("stays");
      if (restoreDraft) toast.success("پیش‌نویس ذخیره‌نشده بازیابی شد");
    } catch (error) {
      toast.error((error as Error).message || "بارگذاری اطلاعات اقامتگاه برای ویرایش ناموفق بود");
    } finally {
      setOpeningEdit(false);
    }
  };
  useEffect(() => {
    adminEditHandlerRef.current = openEdit;
  });

  useEffect(() => {
    if (!adminEditId || !me?.id) return;
    const requestKey = `${me.id}:${adminEditId}`;
    if (adminEditHandledRef.current === requestKey) return;
    adminEditHandledRef.current = requestKey;
    if (me.role !== "ADMIN" && me.role !== "SUPER_ADMIN") {
      toast.error("این مسیر فقط برای مدیر سامانه قابل استفاده است");
      return;
    }
    void adminEditHandlerRef.current(adminEditId, true);
  }, [adminEditId, me?.id, me?.role]);


  const closeStayForm = () => {
    if (adminEditing) {
      // Return to the management list; the admin editor intentionally has no owner draft namespace.
      navigate("/admin/listings");
      return;
    }
    // Closing the modal is not a discard action. Persist uploaded URLs and
    // wizard position; deleteUpload is reserved for explicit discard or
    // the post-save orphan check below.
    persistHostStayDraft();
    setFormOpen(false);
  };

  const discardStayDraft = async () => {
    if (!window.confirm("پیش‌نویس و تغییرات ذخیره‌نشده حذف شوند؟ رسانه‌های متصل به اقامتگاه‌های ثبت‌شده حذف نخواهند شد.")) return;
    if (me?.id) {
      try { window.localStorage.removeItem(hostStayDraftKey(me.id, editingId)); } catch { /* storage is optional */ }
    }
    // Only delete uploads created during this unsaved editing session.
    // form.images/videos also contain persisted files belonging to the saved stay.
    const draftUploads = [...new Set([...newlyUploadedImageUrls, ...newlyUploadedVideoUrls])];
    setNewlyUploadedImageUrls([]);
    setNewlyUploadedVideoUrls([]);
    setFormOpen(false);
    setDraftSaved(false);
    setForm({ ...EMPTY, images: [], videos: [], amenityKeys: [] });
    setStayStep(0);
    if (draftUploads.length) {
      await Promise.allSettled(draftUploads.map((url) => deleteUpload(url)));
    }
    toast.success("پیش‌نویس حذف شد");
  };

  const isIntegerInRange = (value: string, min: number, max: number) => {
    if (!value.trim()) return false;
    const number = Number(value);
    return Number.isInteger(number) && number >= min && number <= max;
  };

  const validateStayStep = (stepIndex: number): string | null => {
    switch (stepIndex) {
      case 0: {
        if (form.title.trim().length < 5) return "عنوان اقامتگاه باید حداقل ۵ نویسه باشد";
        if (form.description.trim().length < 30) return "توضیحات اقامتگاه باید حداقل ۳۰ نویسه باشد";
        if (!form.provinceRegionId && !form.provinceId) return "ابتدا استان اقامتگاه را انتخاب کنید";
        if (!form.cityId && !form.cityRegionId) return "ابتدا شهر مربوط به استان را انتخاب کنید";
        if (form.address.trim().length < 5) return "نشانی یا محدوده اقامتگاه را حداقل در ۵ نویسه وارد کنید";
        const lat = form.lat.trim() ? Number(form.lat) : null;
        const lng = form.lng.trim() ? Number(form.lng) : null;
        if ((lat == null) !== (lng == null)) return "برای ثبت مختصات، طول و عرض جغرافیایی را هر دو وارد کنید";
        if (lat != null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) return "عرض جغرافیایی معتبر نیست";
        if (lng != null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) return "طول جغرافیایی معتبر نیست";
        return null;
      }
      case 1:
        if (!isIntegerInRange(form.capacity, 1, 50)) return "ظرفیت باید بین ۱ تا ۵۰ نفر باشد";
        if (!isIntegerInRange(form.bedrooms, 0, 30)) return "تعداد اتاق خواب باید بین صفر تا ۳۰ باشد";
        if (!isIntegerInRange(form.beds, 0, 50)) return "تعداد تخت باید بین صفر تا ۵۰ باشد";
        if (!isIntegerInRange(form.bathrooms, 0, 20)) return "تعداد سرویس بهداشتی باید بین صفر تا ۲۰ باشد";
        if (!isIntegerInRange(form.floors, 1, 30)) return "تعداد طبقات باید بین ۱ تا ۳۰ باشد";
        if (form.buildArea.trim() && !isIntegerInRange(form.buildArea, 0, 1000000)) return "زیربنا باید عدد صحیح و نامنفی باشد";
        if (form.landArea.trim() && !isIntegerInRange(form.landArea, 0, 1000000)) return "مساحت زمین باید عدد صحیح و نامنفی باشد";
        return null;
      case 2:
        if (!isIntegerInRange(form.basePrice, 1, Number.MAX_SAFE_INTEGER)) return "قیمت پایه هر شب باید عدد صحیح و بیشتر از صفر باشد";
        if (form.weekendPrice.trim() && !isIntegerInRange(form.weekendPrice, 0, Number.MAX_SAFE_INTEGER)) return "قیمت آخر هفته باید عدد صحیح و نامنفی باشد";
        if (form.cleaningFee.trim() && !isIntegerInRange(form.cleaningFee, 0, Number.MAX_SAFE_INTEGER)) return "هزینه نظافت باید عدد صحیح و نامنفی باشد";
        if (form.deposit.trim() && !isIntegerInRange(form.deposit, 0, Number.MAX_SAFE_INTEGER)) return "مبلغ ودیعه باید عدد صحیح و نامنفی باشد";
        if (!isIntegerInRange(form.minNights, 1, 30)) return "حداقل شب اقامت باید بین ۱ تا ۳۰ باشد";
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.checkInTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.checkOutTime)) return "ساعت ورود و خروج را بررسی کنید";
        return null;
      case 3:
        if (uploading) return "تا پایان بارگذاری تصاویر صبر کنید";
        return form.images.length > 0 ? null : "حداقل یک تصویر واقعی برای اقامتگاه اضافه کنید";
      default:
        return null;
    }
  };

  const goNextStayStep = () => {
    if (saving || uploading) return;
    const error = validateStayStep(stayStep);
    if (error) {
      setStayStepError(error);
      toast.error(error);
      return;
    }
    setStayStepError("");
    setStayStep((current) => Math.min(5, current + 1));
  };

  const saveStay = async () => {
    if (saving || uploading) return;
    const userId = me?.id;
    if (!userId) {
      toast.error("برای ذخیره اقامتگاه ابتدا وارد حساب کاربری شوید");
      return;
    }
    for (const stepIndex of [0, 1, 2, 3, 4]) {
      const error = validateStayStep(stepIndex);
      if (error) {
        setStayStep(stepIndex);
        setStayStepError(error);
        toast.error(error);
        return;
      }
    }
    setStayStepError("");
    if (editingId && !adminEditing && editingOriginalStay?.status === "PUBLISHED") {
      const confirmed = window.confirm("با ذخیره تغییرات، اقامتگاه منتشرشده برای بررسی مجدد به وضعیت «در انتظار بررسی» بازمی‌گردد و تا تأیید دوباره از نمایش عمومی خارج می‌شود. ادامه می‌دهید؟");
      if (!confirmed) return;
    }
    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      type: form.type,
      ...(form.provinceId ? { provinceId: form.provinceId } : {}),
      ...(form.provinceRegionId ? { provinceRegionId: form.provinceRegionId } : {}),
      ...(form.cityRegionId ? { cityRegionId: form.cityRegionId } : {}),
      ...(form.cityId ? { cityId: form.cityId } : {}),
      ...(form.regionId ? { regionId: form.regionId } : {}),
      address: form.address.trim(),
      lat: optionalNumber(form.lat),
      lng: optionalNumber(form.lng),
      buildArea: optionalNumber(form.buildArea),
      landArea: optionalNumber(form.landArea),
      bedrooms: Number(form.bedrooms),
      bathrooms: Number(form.bathrooms),
      floors: Number(form.floors),
      capacity: Number(form.capacity),
      beds: Number(form.beds),
      basePrice: Number(form.basePrice),
      weekendPrice: Number(form.weekendPrice || 0),
      cleaningFee: Number(form.cleaningFee || 0),
      deposit: Number(form.deposit || 0),
      minNights: Number(form.minNights),
      checkInTime: form.checkInTime,
      checkOutTime: form.checkOutTime,
      rules: form.rules,
      cancelPolicy: form.cancelPolicy,
      instantBooking: form.instantBooking,
      images: form.images,
      videos: form.videos,
      amenityKeys: form.amenityKeys,
    };

    setSaving(true);
    try {
      const result = editingId
        ? await api.patch<HostStay>(
            adminEditing ? `/api/admin/stays/${editingId}` : `/api/host/stays/${editingId}`,
            payload,
          )
        : await api.post<HostStay>("/api/host/stays", payload);
      await qc.invalidateQueries({ queryKey: ["host-stays", userId] });
      await qc.invalidateQueries({ queryKey: ["admin-properties"] });
      await qc.invalidateQueries({ queryKey: ["admin-listings"] });
      await qc.invalidateQueries({ queryKey: ["stays-search"] });
      await qc.invalidateQueries({ queryKey: ["home"] });
      if (!adminEditing) {
        try { window.localStorage.removeItem(hostStayDraftKey(me.id, editingId)); } catch { /* storage is optional */ }
      }
      setDraftSaved(false);
      const previousStay = editingId ? editingOriginalStay : null;
      const retainedImageUrls = new Set(form.images);
      const retainedVideoMediaUrls = new Set(form.videos.flatMap((video) => [video.url, video.posterUrl ?? ""]));
      const orphanedUrls = [...new Set([
        ...newlyUploadedImageUrls,
        ...newlyUploadedVideoUrls,
        ...(previousStay?.images ?? []),
        ...(previousStay?.videos ?? []).flatMap((video) => [video.url, video.posterUrl ?? ""]),
      ].filter(Boolean))].filter((url) => !retainedImageUrls.has(url) && !retainedVideoMediaUrls.has(url));
      if (orphanedUrls.length) await Promise.allSettled(orphanedUrls.map((url) => deleteUpload(url)));
      setNewlyUploadedImageUrls([]);
      setNewlyUploadedVideoUrls([]);
      setActiveStayId(result.id);
      setEditingOriginalStay(result);
      setEditingId(result.id);
      setFormOpen(false);
      setAdminEditing(false);
      toast.success(editingId ? "اطلاعات اقامتگاه ذخیره شد" : "اقامتگاه ثبت شد و برای نمایش عمومی بررسی می‌شود");
      if (adminEditing) navigate("/admin/listings");
    } catch (error) {
      toast.error((error as Error).message || "ذخیره اقامتگاه انجام نشد");
    } finally {
      setSaving(false);
    }
  };

  const handleImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const imageMaxMB = lookupsQuery.data?.uploadLimits?.imageMaxMB ?? 5;
    const remaining = Math.max(0, 20 - form.images.length);
    if (remaining === 0) {
      toast.error("حداکثر ۲۰ تصویر قابل ثبت است");
      return;
    }
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, remaining)) {
        const supportedImageMime = ["image/jpeg", "image/png", "image/webp"].includes((file.type || "").toLowerCase());
        const genericImageMime = !file.type || file.type === "application/octet-stream";
        const supportedImageExtension = /\\.(jpe?g|png|webp)$/i.test(file.name);
        if (!supportedImageMime && !(genericImageMime && supportedImageExtension)) {
          toast.error(`«${file.name}»: فقط JPG، PNG یا WebP مجاز است`);
          continue;
        }
        if (file.size > imageMaxMB * 1024 * 1024) {
          toast.error(`«${file.name}»: حجم تصویر از ${faNum(imageMaxMB)} مگابایت بیشتر است`);
          continue;
        }
        const result = await uploadImage(file, setUploadProgress, "stays");
        setNewlyUploadedImageUrls((current) => [...current, result.url]);
        setForm((current) => ({ ...current, images: [...current.images, result.url] }));
        toast.success(`تصویر «${file.name}» بارگذاری شد`);
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleVideos = async (files: FileList | null) => {
    if (!files?.length) return;
    const videoMaxMB = lookupsQuery.data?.uploadLimits?.videoMaxMB ?? 50;
    const remaining = Math.max(0, MAX_PROPERTY_VIDEOS - form.videos.length);
    if (remaining === 0) {
      toast.error("حداکثر " + faNum(MAX_PROPERTY_VIDEOS) + " ویدیو برای هر اقامتگاه مجاز است");
      return;
    }
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, remaining)) {
        const mime = (file.type || "").toLowerCase();
        const supportedMime = ["video/mp4", "video/webm"].includes(mime);
        const supportedExtension = /\.(mp4|webm)$/i.test(file.name);
        if (!supportedMime && !((mime === "" || mime === "application/octet-stream") && supportedExtension)) {
          toast.error("«" + file.name + "»: فقط MP4 یا WebM مجاز است");
          continue;
        }
        if (!supportedMime && !supportedExtension) {
          toast.error("«" + file.name + "»: فرمت ویدیو باید MP4 یا WebM باشد");
          continue;
        }
        if (file.size > videoMaxMB * 1024 * 1024) {
          toast.error("«" + file.name + "»: حجم ویدیو از " + faNum(videoMaxMB) + " مگابایت بیشتر است");
          continue;
        }
        const result = await uploadVideo(file, setUploadProgress, "stays");
        setNewlyUploadedVideoUrls((current) => [...current, result.url]);
        setForm((current) => ({
          ...current,
          videos: current.videos.length < MAX_PROPERTY_VIDEOS
            ? [...current.videos, { url: result.url, posterUrl: null }]
            : current.videos,
        }));
        toast.success("ویدیوی «" + file.name + "» بارگذاری شد");
      }
    } catch (error) {
      toast.error((error as Error).message || "بارگذاری ویدیو ناموفق بود");
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const saveCalendarDay = async () => {
    if (!activeStay) return;
    if (!calendarDate || !calendarTo || calendarDate < todayStr() || calendarTo < calendarDate) {
      toast.error("بازه تاریخ معتبر نیست؛ تاریخ پایان باید از تاریخ شروع کوچک‌تر نباشد");
      return;
    }
    const dates: string[] = [];
    for (let date = calendarDate; date <= calendarTo && dates.length <= 180; date = addDaysStr(date, 1)) dates.push(date);
    if (dates.length > 180) {
      toast.error("در هر بار ذخیره حداکثر ۱۸۰ روز قابل تنظیم است");
      return;
    }
    if (calendarPrice.trim() && (!Number.isInteger(Number(calendarPrice)) || Number(calendarPrice) <= 0)) {
      toast.error("قیمت اختصاصی باید عدد صحیح و بیشتر از صفر باشد");
      return;
    }
    setCalendarSaving(true);
    try {
      await api.put(`/api/host/stays/${activeStay.id}/calendar`, {
        items: dates.map((date) => ({ date, price: calendarPrice.trim() ? Number(calendarPrice) : null, isBlocked: calendarBlocked, note: calendarNote })),
      });
      await qc.invalidateQueries({ queryKey: ["host-stay-calendar", activeStay.id] });
      await qc.invalidateQueries({ queryKey: ["stay-availability", activeStay.id] });
      await qc.invalidateQueries({ queryKey: ["stays-search"] });
      toast.success(`تنظیمات ${faNum(dates.length)} روز ذخیره شد`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setCalendarSaving(false);
    }
  };

  if (loading || (!me && loading)) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 space-y-4">
        <div className="h-8 w-56 rounded-xl bg-muted animate-pulse" />
        <div className="h-36 rounded-2xl bg-muted animate-pulse" />
      </div>
    );
  }
  if (!me) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border bg-card p-8 space-y-3">
          <ShieldCheck className="h-10 w-10 mx-auto text-primary" />
          <h1 className="text-lg font-black">ورود به حساب کاربری</h1>
          <p className="text-xs text-muted-foreground">برای ثبت و مدیریت اطلاعات اقامتگاه‌ها ابتدا وارد حساب شوید.</p>
          <Button onClick={() => openAuth("برای مدیریت اقامتگاه‌ها ابتدا وارد حساب شوید")}>ورود / ثبت‌نام</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="vs-host-stays-page mx-auto w-full max-w-7xl px-3 py-4 sm:px-4 sm:py-7 space-y-4 sm:space-y-5 overflow-x-clip" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Building2 className="h-4 w-4 text-primary" /> پنل اختصاصی میزبان</div>
          <h1 className="text-2xl font-black mt-1">مدیریت اقامتگاه‌ها</h1>
          <p className="text-xs text-muted-foreground mt-1">ثبت مشخصات واقعی، نرخ شبانه، تقویم ظرفیت و پیگیری رزروها</p>
        </div>
        <Button onClick={openCreate}><Plus className="h-4 w-4" /> ثبت اقامتگاه جدید</Button>
      </div>

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
        <div className="rounded-2xl border bg-card p-4 flex items-center gap-3"><Building2 className="h-5 w-5 text-primary" /><div><div className="text-[10px] text-muted-foreground">اقامتگاه‌های من</div><div className="text-xl font-black tabular-nums">{faNum(stays.length)}</div></div></div>
        <div className="rounded-2xl border bg-card p-4 flex items-center gap-3"><CalendarCheck className="h-5 w-5 text-primary" /><div><div className="text-[10px] text-muted-foreground">رزروهای ثبت‌شده</div><div className="text-xl font-black tabular-nums">{faNum(stays.reduce((sum, stay) => sum + stay.bookingCount, 0))}</div></div></div>
        <div className="rounded-2xl border bg-card p-4 flex items-center gap-3"><UserRoundIcon /><div><div className="text-[10px] text-muted-foreground">حساب میزبان</div><div className="text-sm font-black">{me.fullName || faNum(me.phone)}</div></div></div>
      </div>

      <div className="rounded-2xl border bg-card p-2">
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          {[
            { key: "stays" as const, label: "اقامتگاه‌های من", icon: Building2 },
            { key: "calendar" as const, label: "تقویم و قیمت", icon: CalendarDays },
            { key: "bookings" as const, label: "رزروها", icon: ClipboardList },
          ].map((item) => (
            <button key={item.key} type="button" onClick={() => setTab(item.key)}
              className={cn("flex min-h-11 items-center justify-center gap-1.5 rounded-xl py-3 px-1 text-[11px] sm:text-xs font-black transition-colors",
                tab === item.key ? "bg-primary text-primary-foreground" : "hover:bg-muted text-muted-foreground")}>
              <item.icon className="h-4 w-4" /> {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "stays" && (
        <>
        <EarningsStrip earnings={earnings.data} loading={earnings.isLoading} />
        <section className="space-y-3">
          {staysQuery.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2">{[1,2].map((n) => <div key={n} className="h-36 rounded-2xl bg-muted animate-pulse" />)}</div>
          ) : staysQuery.error ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-center space-y-2">
              <AlertCircle className="h-7 w-7 mx-auto text-red-600" />
              <p className="text-sm font-bold text-red-800">دریافت اقامتگاه‌ها ناموفق بود</p>
              <Button variant="outline" onClick={() => void staysQuery.refetch()}><RefreshCw className="h-4 w-4" /> تلاش مجدد</Button>
            </div>
          ) : stays.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center space-y-3">
              <Building2 className="h-10 w-10 mx-auto text-primary" />
              <h2 className="font-black">هنوز اقامتگاهی ثبت نکرده‌اید</h2>
              <p className="mx-auto max-w-lg text-xs leading-6 text-muted-foreground">اولین اقامتگاه را با اطلاعات واقعی، تصاویر، قیمت شبانه، ظرفیت و امکانات ثبت کنید. اطلاعات پس از ذخیره در دیتابیس ثبت می‌شود و در صورت فعال بودن تأیید مدیر، پس از بررسی عمومی خواهد شد.</p>
              <Button onClick={openCreate}><Plus className="h-4 w-4" /> شروع ثبت اقامتگاه</Button>
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {stays.map((stay) => (
                <article key={stay.id} className="rounded-2xl border bg-card overflow-hidden">
                  <div className="flex gap-3 p-3">
                    <div className="w-28 h-24 shrink-0 overflow-hidden rounded-xl bg-muted">
                      {stay.images[0] ? <img src={stay.images[0]} alt={stay.title} className="w-full h-full object-cover" /> : <div className="h-full grid place-items-center text-xs text-muted-foreground">بدون تصویر</div>}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2"><StatusChip status={stay.status} /><span className="text-[10px] text-muted-foreground">{stay.code}</span></div>
                      <h2 className="font-black text-sm line-clamp-1">{stay.title}</h2>
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1"><MapPin className="h-3 w-3" /> {stay.regionName || stay.city || stay.address}</p>
                      <div className="flex flex-wrap gap-3 text-[10px] text-muted-foreground">
                        <span>{faNum(stay.capacity)} نفر</span><span>{faNum(stay.bedrooms)} خواب</span><span>{faNum(stay.bookingCount)} رزرو</span>
                      </div>
                      <div className="text-xs font-black text-primary">{money(stay.basePrice)} تومان <span className="font-medium text-muted-foreground">/ شب</span></div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t p-3">
                    <Button size="sm" variant="outline" disabled={openingEdit} onClick={() => void openEdit(stay)}><Pencil className="h-3.5 w-3.5" /> {openingEdit ? "در حال بارگذاری…" : "ویرایش مشخصات"}</Button>
                    <Button size="sm" variant="outline" onClick={() => { setActiveStayId(stay.id); setTab("calendar"); }}><CalendarDays className="h-3.5 w-3.5" /> تقویم و نرخ‌ها</Button>
                    {stay.status === "PUBLISHED" && <a href={`/stay/${encodeURIComponent(stay.slug ?? stay.id)}`} className="inline-flex h-8 items-center rounded-lg border px-3 text-xs font-bold hover:bg-muted">مشاهده صفحه</a>}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        </>
      )}

      {tab === "calendar" && (
        <section className="space-y-3">
          {!activeStay ? (
            <div className="rounded-2xl border border-dashed p-8 text-center space-y-2"><Building2 className="h-8 w-8 mx-auto text-primary" /><p className="text-sm font-bold">ابتدا یک اقامتگاه ثبت کنید</p><Button onClick={openCreate}>ثبت اقامتگاه</Button></div>
          ) : (
            <>
              <div className="rounded-2xl border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div><h2 className="font-black text-sm">تقویم قیمت و ظرفیت</h2><p className="text-[11px] text-muted-foreground mt-1">{activeStay.title} · قیمت پیش‌فرض {money(activeStay.basePrice)} تومان</p></div>
                  <Select value={activeStay.id} onValueChange={setActiveStayId}>
                    <SelectTrigger className="w-full sm:w-64"><SelectValue /></SelectTrigger>
                    <SelectContent>{stays.map((stay) => <SelectItem key={stay.id} value={stay.id}>{stay.title}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="از تاریخ">
                    <JalaliDatePicker
                      value={calendarDate}
                      onChange={(nextDate) => { setCalendarDate(nextDate); if (calendarTo < nextDate) setCalendarTo(nextDate); }}
                      min={todayStr()}
                      max={addDaysStr(todayStr(), 366)}
                      className="w-full"
                      buttonClassName="h-10"
                      placeholder="انتخاب تاریخ شروع"
                    />
                  </Field>
                  <Field label="تا تاریخ (برای ثبت گروهی)">
                    <JalaliDatePicker
                      value={calendarTo}
                      onChange={setCalendarTo}
                      min={calendarDate || todayStr()}
                      max={addDaysStr(todayStr(), 366)}
                      className="w-full"
                      buttonClassName="h-10"
                      placeholder="انتخاب تاریخ پایان"
                    />
                  </Field>
                  <Field label="قیمت اختصاصی این شب (تومان)" hint="خالی بگذارید تا قیمت پایه یا قیمت آخر هفته اعمال شود.">
                    <CurrencyInput value={calendarPrice} onValueChange={setCalendarPrice} placeholder="مثلاً ۲۵۰۰۰۰۰" />
                  </Field>
                  <Field label="یادداشت میزبان">
                    <Input value={calendarNote} onChange={(e) => setCalendarNote(e.target.value)} maxLength={250} placeholder="مثلاً قیمت تعطیلات یا تعمیرات" />
                  </Field>
                  <div className="flex items-center justify-between rounded-xl border p-3">
                    <div><div className="text-xs font-bold">مسدودکردن این تاریخ</div><div className="text-[10px] text-muted-foreground">این شب برای رزرو مهمان غیرفعال می‌شود</div></div>
                    <Switch checked={calendarBlocked} onCheckedChange={setCalendarBlocked} />
                  </div>
                </div>
                <Button className="mt-4" disabled={calendarSaving || !calendarDate} onClick={() => void saveCalendarDay()}>
                  {calendarSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} ذخیره تاریخ و قیمت
                </Button>
              </div>
              <div className="rounded-2xl border bg-card p-4">
                <h3 className="font-black text-sm mb-3">روزهای دارای تنظیم اختصاصی</h3>
                {calendarQuery.isLoading ? <p className="text-xs text-muted-foreground">در حال دریافت داده‌های تقویم…</p>
                  : calendarQuery.error ? <Button size="sm" variant="outline" onClick={() => void calendarQuery.refetch()}>تلاش مجدد</Button>
                  : (calendarQuery.data?.days ?? []).length === 0 ? <p className="text-xs text-muted-foreground">هنوز قیمت اختصاصی یا روز مسدودشده ثبت نشده است.</p>
                  : <div className="divide-y">{calendarQuery.data!.days.map((day) => (
                    <div key={day.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <span className="font-bold">{faDate(day.date)}</span>
                      <span className={day.isBlocked ? "text-red-600 font-bold flex items-center gap-1" : "text-muted-foreground"}>{day.isBlocked ? <><Ban className="h-3 w-3" /> مسدود</> : day.price != null ? `${money(day.price)} تومان` : "قیمت پایه"}</span>
                      {day.note && <span className="text-[10px] text-muted-foreground">{day.note}</span>}
                    </div>
                  ))}</div>}
              </div>
            </>
          )}
        </section>
      )}

      {tab === "bookings" && (
        <section className="rounded-2xl border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="font-black text-sm">رزروهای اقامتگاه‌های شما</h2><p className="text-[11px] text-muted-foreground mt-1">اطلاعات مهمان فقط برای میزبان صاحب اقامتگاه نمایش داده می‌شود.</p></div>
            <Select value={bookingStatus} onValueChange={setBookingStatus}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">همه وضعیت‌ها</SelectItem>
                {Object.entries(BOOKING_LABELS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {bookingsQuery.isLoading ? <p className="text-xs text-muted-foreground">در حال دریافت رزروها…</p>
            : bookingsQuery.error ? <div className="text-xs text-red-700 flex items-center gap-2"><AlertCircle className="h-4 w-4" /> دریافت رزروها ناموفق بود <Button size="sm" variant="outline" onClick={() => void bookingsQuery.refetch()}>تلاش مجدد</Button></div>
            : (bookingsQuery.data?.items ?? []).length === 0 ? <p className="text-xs text-muted-foreground text-center py-8">برای این فیلتر رزروی ثبت نشده است.</p>
            : <div className="space-y-2">{bookingsQuery.data!.items.map((booking) => (
              <article key={booking.id} className="rounded-xl border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><div className="text-xs font-black">{booking.property.title}</div><div className="text-[10px] text-muted-foreground mt-1">{booking.code}</div></div>
                  <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-bold">{BOOKING_LABELS[booking.status] ?? booking.status}</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-3 mt-3 text-xs">
                  <div><span className="text-muted-foreground">مهمان: </span><b>{booking.guestName}</b></div>
                  <div><span className="text-muted-foreground">تماس: </span><b dir="ltr">{faNum(booking.guestPhone)}</b></div>
                  <div><span className="text-muted-foreground">مهمان‌ها: </span><b>{faNum(booking.adults + booking.children)} نفر</b></div>
                  <div><span className="text-muted-foreground">ورود: </span><b>{faDate(booking.checkIn)}</b></div>
                  <div><span className="text-muted-foreground">خروج: </span><b>{faDate(booking.checkOut)}</b></div>
                  <div><span className="text-muted-foreground">مدت: </span><b>{faNum(booking.nights)} شب</b></div>
                </div>
                <div className="mt-3 pt-2 border-t flex justify-between text-xs"><span className="text-muted-foreground">مبلغ رزرو</span><b className="text-primary">{money(booking.totalAmount)} تومان</b></div>
              </article>
            ))}</div>}
        </section>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-[80] bg-black/50 p-0 sm:p-6 overflow-y-auto overscroll-contain" role="dialog" aria-modal="true" aria-label="فرم ثبت اقامتگاه">
          <div className="mx-auto min-h-full w-full max-w-4xl rounded-none sm:my-4 sm:min-h-0 sm:rounded-2xl bg-background shadow-2xl">
            <div className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b bg-background/95 backdrop-blur p-3.5 pt-[calc(env(safe-area-inset-top)+0.75rem)] sm:rounded-t-2xl sm:p-4">
              <div className="min-w-0"><h2 className="font-black">{editingId ? "ویرایش اقامتگاه" : "ثبت اقامتگاه واقعی"}</h2><p className="text-[10px] text-muted-foreground mt-1">{adminEditing ? `کد اقامتگاه: ${editingOriginalStay?.code ?? "—"} · وضعیت: ${STATUS_LABELS[editingOriginalStay?.status ?? ""] ?? "نامشخص"}` : "فیلدهای ستاره‌دار برای تکمیل ثبت ضروری‌اند."}</p><p className="text-[10px] text-primary mt-1" aria-live="polite">{adminEditing ? "ویرایش مدیریتی؛ وضعیت انتشار حفظ می‌شود" : draftSaved ? "پیش‌نویس ذخیره شد" : "ذخیره خودکار اطلاعات و رسانه‌ها فعال است"}</p></div>
              <div className="flex shrink-0 items-center gap-1">
                {adminEditing
                  ? <Button type="button" size="sm" variant="outline" onClick={() => navigate("/admin/listings")} disabled={saving || uploading}>بازگشت به مدیریت آگهی‌ها</Button>
                  : <Button type="button" size="sm" variant="outline" onClick={() => void discardStayDraft()} disabled={saving || uploading}>حذف پیش‌نویس</Button>}
                <button type="button" onClick={closeStayForm} disabled={saving || uploading} className="rounded-lg p-2 hover:bg-muted disabled:opacity-50" aria-label="بستن"><X className="h-5 w-5" /></button>
              </div>
            </div>
            <div className="p-3.5 sm:p-6 space-y-5 sm:space-y-6 pb-28 sm:pb-6">
              <div className="rounded-2xl border bg-muted/30 p-3 sm:p-4">
                <div className="flex items-center justify-between gap-2 mb-2"><span className="text-xs font-black">مرحله {faNum(stayStep + 1)} از ۶</span><span className="text-xs text-muted-foreground">{["اطلاعات پایه","مشخصات فیزیکی","قیمت و شرایط","رسانه‌ها","امکانات","بازبینی نهایی"][stayStep]}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{width:`${((stayStep+1)/6)*100}%`}} /></div>
                <div className="mt-3 flex max-w-full flex-wrap gap-1 overflow-x-auto pb-1" aria-label="مراحل ثبت اقامتگاه">{["پایه","مشخصات","قیمت","رسانه","امکانات","بازبینی"].map((label,i)=><button type="button" key={label} disabled={i > stayStep || saving || uploading} aria-current={i === stayStep ? "step" : undefined} onClick={()=>{if(i <= stayStep){setStayStep(i);setStayStepError("");}}} className={cn("min-h-10 shrink-0 rounded-full px-3 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50", i===stayStep ? "bg-primary text-primary-foreground" : i<stayStep ? "bg-primary/10 text-primary" : "bg-background border text-muted-foreground")}>{faNum(i+1)}. {label}</button>)}</div>
              </div>
              <section className={cn("space-y-3", stayStep !== 0 && "hidden")}>
                <h3 className="font-black text-sm">اطلاعات پایه و موقعیت</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="عنوان اقامتگاه *"><Input value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={120} placeholder="مثلاً باغ‌ویلای استخردار در جاده سنتو" /></Field>
                  <Field label="نوع اقامتگاه *">
                    <Select value={form.type} onValueChange={(value) => set("type", value)}>
                      <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(STAY_TYPES).map(([key,label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <div className="md:col-span-2"><Field label="توضیحات کامل *"><Textarea rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={5000} placeholder="درباره امکانات، دسترسی، وضعیت بنا و شرایط اقامت توضیح دهید…" /></Field></div>
                  <Field label="استان *">
                    <select
                      value={form.provinceRegionId}
                      disabled={regionsTreeQuery.isLoading || regionsTreeQuery.isError || provinceRegionOptions.length === 0}
                      onChange={(event) => {
                        const nextProvinceRegion = provinceRegionOptions.find((region) => region.id === event.target.value);
                        const nextLegacyProvince = nextProvinceRegion
                          ? provinceOptions.find((province) => normalizeGeoName(province.name) === normalizeGeoName(nextProvinceRegion.name))
                          : null;
                        setForm((current) => ({
                          ...current,
                          provinceRegionId: nextProvinceRegion?.id ?? "",
                          provinceId: nextLegacyProvince?.id ?? "",
                          cityRegionId: "",
                          cityId: "",
                          regionId: "",
                          regionName: "",
                          regionOption: null,
                        }));
                      }}
                      className="h-10 w-full rounded-md border bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="">انتخاب استان</option>
                      {provinceRegionOptions.map((province) => <option key={province.id} value={province.id}>{province.name}</option>)}
                    </select>
                    {regionsTreeQuery.isLoading && <span className="block text-[10px] text-muted-foreground">در حال دریافت استان‌ها…</span>}
                    {regionsTreeQuery.isError && <div className="flex items-center justify-between gap-2 text-[10px] text-destructive"><span>دریافت ساختار استان‌ها ناموفق بود.</span><Button type="button" size="sm" variant="outline" onClick={() => void regionsTreeQuery.refetch()}>تلاش مجدد</Button></div>}
                    {!regionsTreeQuery.isLoading && !regionsTreeQuery.isError && regionsTreeQuery.data && provinceRegionOptions.length === 0 && <span className="block text-[10px] text-muted-foreground">استان فعالی در ساختار مناطق ثبت نشده است.</span>}
                    {selectedProvinceRegion && <span className="block text-[10px] text-muted-foreground">{selectedProvinceRegion.path}</span>}
                  </Field>
                  <Field label="شهر *">
                    <RegionCombobox
                      value={cityRegionOption}
                      onChange={(option) => {
                        const selected = option ? flatRegions.find((region) => region.id === option.id && region.type === "CITY") : null;
                        setForm((current) => ({
                          ...current,
                          cityRegionId: selected?.id ?? "",
                          cityId: selected?.legacyCityId ?? "",
                          regionId: "",
                          regionName: "",
                          regionOption: null,
                        }));
                      }}
                      provinceId={form.provinceRegionId || undefined}
                      type="CITY"
                      disabled={!form.provinceRegionId || regionsTreeQuery.isError}
                      placeholder="انتخاب شهر از استان انتخاب‌شده"
                      emptyHint="شهری در این استان ثبت نشده است."
                    />
                    {regionsTreeQuery.isLoading && <span className="block text-[10px] text-muted-foreground">در حال دریافت شهرها…</span>}
                    {form.provinceId && regionsTreeQuery.data && !form.provinceRegionId && <span className="block text-[10px] text-destructive">برای این استان، گره فعال متناظر در ساختار مناطق پیدا نشد؛ انتخاب شهر تا اصلاح داده‌های جغرافیایی غیرفعال است.</span>}
                    {regionsTreeQuery.isError && <div className="flex items-center justify-between gap-2 text-[10px] text-destructive"><span>دریافت شهرها ناموفق بود.</span><Button type="button" size="sm" variant="outline" onClick={() => void regionsTreeQuery.refetch()}>تلاش مجدد</Button></div>}
                    {cityRegionOption?.path && <span className="block text-[10px] text-muted-foreground">مسیر انتخاب‌شده: {cityRegionOption.path}</span>}
                    {!cityRegionOption && legacyCity && <span className="block text-[10px] text-muted-foreground">شهر فعلی از اطلاعات قدیمی: {legacyCity.provinceName} ← {legacyCity.name}؛ برای تغییر، شهر متناظر را از فهرست مناطق انتخاب کنید.</span>}
                  </Field>
                  <Field label="منطقه / محدوده (اختیاری)" hint="همه محدوده‌های فعالِ مرتبط با شهر جستجو می‌شوند؛ نام‌های محلی و نام‌های جایگزین نیز قابل جستجو هستند.">
                    <RegionCombobox
                      value={form.regionOption}
                      onChange={(region) => setForm((current) => ({
                        ...current,
                        regionOption: region,
                        regionId: region?.id ?? "",
                        regionName: region?.name ?? "",
                        ...(region?.legacyCityId ? { cityId: region.legacyCityId } : {}),
                      }))}
                      provinceId={form.provinceRegionId || undefined}
                      cityId={form.cityId || undefined}
                      parentId={form.cityRegionId || undefined}
                      excludeType={["COUNTRY", "PROVINCE", "COUNTY", "CITY"]}
                      disabled={!form.provinceRegionId || (!form.cityRegionId && !form.cityId) || regionsTreeQuery.isError}
                      placeholder="جستجوی محدوده مانند رضویه، ناظریه، چهارفصل یا شاهنامه"
                      emptyHint="در این شهر منطقه فعالی با این نام ثبت نشده است."
                    />
                    {regionsTreeQuery.isLoading && <span className="block text-[10px] text-muted-foreground">در حال دریافت ساختار مناطق…</span>}
                    {regionsTreeQuery.isError && <div className="flex items-center justify-between gap-2 text-[10px] text-destructive"><span>ساختار مناطق دریافت نشد.</span><Button type="button" size="sm" variant="outline" onClick={() => void regionsTreeQuery.refetch()}>تلاش مجدد</Button></div>}
                    {form.regionOption?.path && <span className="block text-[10px] text-muted-foreground">{form.regionOption.path}</span>}
                  </Field>
                  <div className="md:col-span-2"><Field label="نشانی یا محدوده *"><Input value={form.address} onChange={(e) => set("address", e.target.value)} maxLength={500} placeholder="نشانی یا توضیح قابل‌فهم برای مهمان" /></Field></div>
                  <Field label="عرض جغرافیایی (اختیاری)"><Input inputMode="decimal" dir="ltr" value={form.lat} onChange={(e) => set("lat", e.target.value)} placeholder="36.3" /></Field>
                  <Field label="طول جغرافیایی (اختیاری)"><Input inputMode="decimal" dir="ltr" value={form.lng} onChange={(e) => set("lng", e.target.value)} placeholder="59.5" /></Field>
                  <div className="md:col-span-2 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold flex items-center gap-1.5"><MapPin className="h-4 w-4 text-primary" /> انتخاب موقعیت اقامتگاه روی نقشه</span>
                      {hasSelectedCoordinates && (
                        <Button type="button" size="sm" variant="outline" onClick={() => setForm((current) => ({ ...current, lat: "", lng: "" }))}>
                          پاک کردن موقعیت
                        </Button>
                      )}
                    </div>
                    <MapView
                      picker
                      picked={hasSelectedCoordinates ? { lat: selectedLat, lng: selectedLng } : null}
                      center={hasSelectedCoordinates ? [selectedLat, selectedLng] : undefined}
                      onPick={(position) => {
                        setForm((current) => ({
                          ...current,
                          lat: position.lat.toFixed(7),
                          lng: position.lng.toFixed(7),
                        }));
                        setStayStepError("");
                      }}
                      height={300}
                      enableRegionSearch={false}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {hasSelectedCoordinates
                        ? `مختصات انتخاب‌شده: ${selectedLat.toFixed(5)}, ${selectedLng.toFixed(5)}`
                        : "برای تعیین موقعیت، روی نقطه موردنظر نقشه کلیک کنید."}
                    </p>
                  </div>
                </div>
              </section>

              <section className={cn("space-y-3", stayStep !== 1 && "hidden")}>
                <h3 className="font-black text-sm">ظرفیت و مشخصات فیزیکی</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <Field label="ظرفیت نفر"><Input type="number" min="1" max="50" value={form.capacity} onChange={(e) => set("capacity", e.target.value)} /></Field>
                  <Field label="تعداد اتاق"><Input type="number" min="0" max="30" value={form.bedrooms} onChange={(e) => set("bedrooms", e.target.value)} /></Field>
                  <Field label="تعداد تخت"><Input type="number" min="0" max="50" value={form.beds} onChange={(e) => set("beds", e.target.value)} /></Field>
                  <Field label="سرویس بهداشتی"><Input type="number" min="0" max="20" value={form.bathrooms} onChange={(e) => set("bathrooms", e.target.value)} /></Field>
                  <Field label="طبقات"><Input type="number" min="1" max="30" value={form.floors} onChange={(e) => set("floors", e.target.value)} /></Field>
                  <Field label="زیربنا (متر مربع)"><Input type="number" min="0" value={form.buildArea} onChange={(e) => set("buildArea", e.target.value)} /></Field>
                  <Field label="مساحت زمین (متر مربع)"><Input type="number" min="0" value={form.landArea} onChange={(e) => set("landArea", e.target.value)} /></Field>
                  <Field label="حداقل شب اقامت"><Input type="number" min="1" max="30" value={form.minNights} onChange={(e) => set("minNights", e.target.value)} /></Field>
                </div>
              </section>

              <section className={cn("space-y-3", stayStep !== 2 && "hidden")}>
                <h3 className="font-black text-sm">قیمت‌گذاری و شرایط رزرو</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  <Field label="قیمت پایه هر شب (تومان) *"><CurrencyInput value={form.basePrice} onValueChange={(value) => set("basePrice", value)} placeholder="مثلاً ۲۵۰۰۰۰۰" /></Field>
                  <Field label="قیمت پنجشنبه و جمعه"><CurrencyInput value={form.weekendPrice} onValueChange={(value) => set("weekendPrice", value)} placeholder="خالی یا صفر = قیمت پایه" /></Field>
                  <Field label="هزینه نظافت (تومان)"><CurrencyInput value={form.cleaningFee} onValueChange={(value) => set("cleaningFee", value)} /></Field>
                  <Field label="ودیعه / مبلغ ضمانت (تومان)"><CurrencyInput value={form.deposit} onValueChange={(value) => set("deposit", value)} /></Field>
                  <Field label="ساعت تحویل"><PersianTimePicker label="ساعت تحویل" value={form.checkInTime} onChange={(value) => set("checkInTime", value)} /></Field>
                  <Field label="ساعت تخلیه"><PersianTimePicker label="ساعت تخلیه" value={form.checkOutTime} onChange={(value) => set("checkOutTime", value)} /><span className="block text-[10px] text-muted-foreground">زمان تخلیه مربوط به روز پایان رزرو است.</span></Field>
                  <Field label="قانون لغو رزرو">
                    <Select value={form.cancelPolicy} onValueChange={(value) => set("cancelPolicy", value)}>
                      <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                        <SelectItem value="FLEXIBLE">منعطف</SelectItem><SelectItem value="MODERATE">متوسط</SelectItem><SelectItem value="STRICT">سخت‌گیرانه</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <div className="md:col-span-3 rounded-xl border bg-muted/30 p-3 text-[11px] leading-6 text-muted-foreground">
                    {form.cancelPolicy === "FLEXIBLE" && "سیاست منعطف: شرایط لغو با درجه انعطاف بیشتر؛ جزئیات بازپرداخت طبق تنظیمات اجرایی همین سیاست در سامانه محاسبه می‌شود."}
                    {form.cancelPolicy === "MODERATE" && "سیاست متوسط: شرایط لغو با انعطاف متوسط؛ جزئیات بازپرداخت طبق تنظیمات اجرایی همین سیاست در سامانه محاسبه می‌شود."}
                    {form.cancelPolicy === "STRICT" && "سیاست سخت‌گیرانه: شرایط لغو محدودتر؛ جزئیات بازپرداخت طبق تنظیمات اجرایی همین سیاست در سامانه محاسبه می‌شود."}
                  </div>
                  <div className="flex items-center justify-between rounded-xl border p-3"><div><div className="text-xs font-bold">رزرو فوری</div><div className="text-[10px] text-muted-foreground">بدون تأیید دستی میزبان</div></div><Switch checked={form.instantBooking} onCheckedChange={(checked) => set("instantBooking", checked)} /></div>
                  <div className="md:col-span-3"><Field label="قوانین اقامتگاه"><Textarea rows={3} value={form.rules} onChange={(e) => set("rules", e.target.value)} maxLength={3000} placeholder="مثلاً ورود حیوان خانگی ممنوع، ارائه مدرک شناسایی الزامی…" /></Field></div>
                </div>
              </section>

              <section className={cn("space-y-3", stayStep !== 3 && "hidden")}>
                <div className="flex items-center justify-between gap-2"><h3 className="font-black text-sm">رسانه‌های واقعی اقامتگاه *</h3><span className="text-[10px] text-muted-foreground">{faNum(form.images.length)} / ۲۰ تصویر</span></div>
                <label className="flex min-h-28 cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-muted/30 p-5 text-xs font-bold hover:border-primary/50 active:bg-primary/5">
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-5 w-5 text-primary" />}
                  {uploading ? `در حال آپلود ${faNum(uploadProgress)}٪` : "انتخاب تصاویر JPG / PNG / WebP"}
                  <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="انتخاب تصاویر اقامتگاه از گالری یا دوربین" disabled={uploading || form.images.length >= 20} onChange={(e) => { void handleImages(e.target.files); e.currentTarget.value = ""; }} />
                </label>
                {form.images.length > 0 && <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">{form.images.map((url, index) => (
                  <div key={url} className="relative aspect-square overflow-hidden rounded-xl border bg-muted">
                    <img src={url} alt={`تصویر ${index+1}`} className="h-full w-full object-cover" />
                    <div className="absolute left-1 top-1 flex gap-1">
                      <button type="button" disabled={index === 0} onClick={() => setForm((current) => { const images = [...current.images]; [images[index - 1], images[index]] = [images[index], images[index - 1]]; return { ...current, images }; })} className="rounded-full bg-black/70 p-1 text-white disabled:opacity-40" aria-label="انتقال تصویر به جایگاه قبلی"><ArrowUp className="h-3.5 w-3.5" /></button>
                      <button type="button" disabled={index === form.images.length - 1} onClick={() => setForm((current) => { const images = [...current.images]; [images[index + 1], images[index]] = [images[index], images[index + 1]]; return { ...current, images }; })} className="rounded-full bg-black/70 p-1 text-white disabled:opacity-40" aria-label="انتقال تصویر به جایگاه بعدی"><ArrowDown className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => set("images", form.images.filter((_, i) => i !== index))} className="rounded-full bg-black/70 p-1 text-white" aria-label="حذف تصویر"><X className="h-3.5 w-3.5" /></button>
                    </div>
                    {index === 0 && <span className="absolute bottom-1 right-1 rounded bg-primary px-1.5 py-0.5 text-[9px] text-white">تصویر اصلی</span>}
                  </div>
                ))}</div>}
                <p className="text-[10px] text-muted-foreground">تصویر اول به‌عنوان تصویر اصلی انتخاب می‌شود. با دکمه‌های بالا و پایین ترتیب تصاویر را تغییر دهید.</p>
                <div className="space-y-3 rounded-2xl border p-3 sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-2 text-sm font-bold"><Video className="h-4 w-4 text-primary" /> ویدیوهای معرفی اقامتگاه</h4>
                    <span className="text-[10px] text-muted-foreground">{faNum(form.videos.length)} / {faNum(MAX_PROPERTY_VIDEOS)} ویدیو</span>
                  </div>
                  <label className="flex min-h-24 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed bg-muted/30 p-4 text-xs font-bold hover:border-primary/50">
                    <Video className="h-5 w-5 text-primary" /> انتخاب ویدیوهای MP4 / WebM
                    <input className="sr-only" type="file" accept="video/mp4,video/webm,.mp4,.webm" multiple aria-label="انتخاب ویدیوهای معرفی اقامتگاه" disabled={uploading || form.videos.length >= MAX_PROPERTY_VIDEOS} onChange={(e) => { void handleVideos(e.target.files); e.currentTarget.value = ""; }} />
                  </label>
                  {form.videos.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{form.videos.map((video, index) => (
                    <div key={video.url} className="relative min-w-0 overflow-hidden rounded-xl border bg-muted/20">
                      <video src={video.url} poster={video.posterUrl ?? undefined} controls preload="metadata" playsInline className="aspect-video w-full bg-black" aria-label={"ویدیوی معرفی شماره " + (index + 1)} />
                      <div className="flex items-center justify-between gap-2 p-2">
                        <span className="truncate text-[10px] text-muted-foreground">ویدیوی {faNum(index + 1)}</span>
                        <button type="button" onClick={() => set("videos", form.videos.filter((_, i) => i !== index))} className="rounded-full p-1.5 text-destructive hover:bg-destructive/10" aria-label="حذف ویدیو"><X className="h-4 w-4" /></button>
                      </div>
                    </div>
                  ))}</div>}
                  <p className="text-[10px] leading-5 text-muted-foreground">حداکثر پنج ویدیو؛ سقف حجم هر فایل {faNum(lookupsQuery.data?.uploadLimits?.videoMaxMB ?? 50)} مگابایت است. پس از ثبت، ویدیوها در اطلاعات اقامتگاه ذخیره می‌شوند.</p>
                </div>
              </section>

              <section className={cn("space-y-3", stayStep !== 4 && "hidden")}>
                <h3 className="font-black text-sm">امکانات</h3>
                {lookupsQuery.isLoading ? <p className="text-xs text-muted-foreground">در حال دریافت امکانات واقعی…</p>
                  : <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">{(lookupsQuery.data?.amenities ?? []).map((amenity) => (
                    <label key={amenity.key} className="flex items-center gap-2 rounded-lg border p-2.5 text-xs">
                      <Checkbox checked={form.amenityKeys.includes(amenity.key)} onCheckedChange={(checked) => set("amenityKeys", checked ? [...form.amenityKeys, amenity.key] : form.amenityKeys.filter((key) => key !== amenity.key))} />
                      <span>{amenity.name}</span>
                    </label>
                  ))}</div>}
              </section>

              <section className={cn("space-y-3", stayStep !== 5 && "hidden")}>
                <div className="flex items-center justify-between gap-2"><h3 className="font-black text-sm">بازبینی نهایی اقامتگاه</h3><span className="text-[10px] text-muted-foreground">پیش از ثبت، اطلاعات را مرور کنید.</span></div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border p-3 space-y-2">
                    <div className="flex items-center justify-between"><b className="text-xs">اطلاعات و موقعیت</b><Button type="button" size="sm" variant="ghost" onClick={() => setStayStep(0)}>ویرایش</Button></div>
                    <p className="text-sm font-bold">{form.title || "عنوان ثبت نشده"}</p>
                    <p className="text-xs text-muted-foreground">{STAY_TYPES[form.type] ?? form.type} · {cityRegionNode?.name ?? "شهر ثبت نشده"} · {form.regionName || "بدون منطقه منتخب"}</p>
                    <p className="text-xs text-muted-foreground">{form.address || "نشانی ثبت نشده"}</p>
                  </div>
                  <div className="rounded-xl border p-3 space-y-2">
                    <div className="flex items-center justify-between"><b className="text-xs">قیمت و شرایط رزرو</b><Button type="button" size="sm" variant="ghost" onClick={() => setStayStep(2)}>ویرایش</Button></div>
                    <p className="text-sm font-bold">{form.basePrice ? money(Number(form.basePrice)) + " تومان / شب" : "قیمت ثبت نشده"}</p>
                    <p className="text-xs text-muted-foreground">تحویل {faNum(form.checkInTime)} · تخلیه {faNum(form.checkOutTime)}</p>
                    <p className="text-xs text-muted-foreground">سیاست لغو: {form.cancelPolicy === "FLEXIBLE" ? "منعطف" : form.cancelPolicy === "STRICT" ? "سخت‌گیرانه" : "متوسط"} · حداقل {faNum(form.minNights)} شب</p>
                  </div>
                  <div className="rounded-xl border p-3 space-y-2">
                    <div className="flex items-center justify-between"><b className="text-xs">تصاویر و ویدیوها</b><Button type="button" size="sm" variant="ghost" onClick={() => setStayStep(3)}>ویرایش رسانه</Button></div>
                    <p className="text-xs text-muted-foreground">{faNum(form.images.length)} تصویر · {faNum(form.videos.length)} ویدیو</p>
                    {form.images[0] && <img src={form.images[0]} alt="تصویر اصلی اقامتگاه" className="h-28 w-40 rounded-lg border object-cover" />}
                  </div>
                  <div className="rounded-xl border p-3 space-y-2">
                    <div className="flex items-center justify-between"><b className="text-xs">امکانات انتخاب‌شده</b><Button type="button" size="sm" variant="ghost" onClick={() => setStayStep(4)}>ویرایش</Button></div>
                    <p className="text-xs text-muted-foreground">{faNum(form.amenityKeys.length)} امکان انتخاب شده است.</p>
                    <div className="flex flex-wrap gap-1.5">{(lookupsQuery.data?.amenities ?? []).filter((item) => form.amenityKeys.includes(item.key)).map((item) => <span key={item.key} className="rounded-full bg-muted px-2 py-1 text-[10px]">{item.name}</span>)}</div>
                  </div>
                </div>
                <p className="rounded-xl bg-muted/40 p-3 text-[11px] leading-6 text-muted-foreground">با ثبت نهایی، اطلاعات به نام حساب میزبان ذخیره و مطابق تنظیمات تأیید مدیر برای بررسی یا انتشار ارسال می‌شود.</p>
              </section>

              {stayStepError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs leading-5 text-destructive">{stayStepError}</p>}
              <div className="sticky bottom-0 z-20 -mx-3.5 mt-2 flex flex-col gap-3 border-t bg-background/95 px-3.5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur sm:static sm:mx-0 sm:flex-row sm:items-center sm:justify-between sm:bg-transparent sm:px-0 sm:pt-4 sm:pb-0">
                <p className="max-w-xl text-[10px] leading-5 text-muted-foreground">اطلاعات ثبت‌شده به نام حساب میزبان شما ذخیره می‌شود. انتشار عمومی پس از بررسی مدیر انجام خواهد شد (مگر اینکه تأیید مدیر غیرفعال شده باشد).</p>
                <div className="grid grid-cols-2 gap-2 w-full sm:hidden">
                  <Button type="button" variant="outline" className="min-h-11" disabled={saving || uploading} onClick={() => stayStep > 0 ? (setStayStep(stayStep - 1), setStayStepError("")) : closeStayForm()}>{stayStep > 0 ? "مرحله قبل" : "انصراف"}</Button>
                  {stayStep < 5
                    ? <Button type="button" className="min-h-11" disabled={saving || uploading} onClick={goNextStayStep}>مرحله بعد</Button>
                    : <Button type="button" className="min-h-11" disabled={saving || uploading} onClick={() => void saveStay()}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{editingId ? "ذخیره تغییرات" : "ثبت اقامتگاه"}</Button>}
                </div>
                <div className="hidden sm:flex sm:w-auto sm:items-center sm:gap-2">
                  <Button type="button" variant="outline" className="min-h-11" disabled={saving || uploading} onClick={() => stayStep > 0 ? (setStayStep(stayStep - 1), setStayStepError("")) : closeStayForm()}>{stayStep > 0 ? "مرحله قبل" : "انصراف"}</Button>
                  {stayStep < 5
                    ? <Button type="button" className="min-h-11" disabled={saving || uploading} onClick={goNextStayStep}>مرحله بعد</Button>
                    : <Button type="button" className="min-h-11" disabled={saving || uploading} onClick={() => void saveStay()}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{editingId ? "ذخیره تغییرات" : "ثبت اقامتگاه"}</Button>}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UserRoundIcon() {
  return <span className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-primary text-sm font-black">م</span>;
}

function EarningsStrip({ earnings, loading }: { earnings: EarningsT | undefined; loading: boolean }) {
  if (loading) return <div className="mb-4 h-24 animate-pulse rounded-2xl bg-muted" />;
  if (!earnings || earnings.staysCount === 0) return null;
  const cards = [
    { label: "درآمد خالص شما (تسویه‌شده)", value: money(earnings.payoutTotal) + " تومان" },
    { label: "رزروهای تأیید/تکمیل", value: faNum(earnings.confirmedBookings) },
    { label: "شب‌های فروخته‌شده", value: faNum(earnings.nightsSold) },
    { label: "اشغال ۹۰ روز اخیر", value: faNum(earnings.occupancyPct90d) + "٪" },
  ];
  const maxPayout = Math.max(1, ...earnings.monthly.map((m) => m.payout));
  return (
    <div className="mb-5 rounded-2xl border bg-card p-4" aria-label="داشبورد درآمد میزبان">
      <h2 className="mb-3 text-sm font-black">داشبورد درآمد میزبان (دادهٔ واقعی رزروها)</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border p-3 text-center">
            <div className="text-sm font-bold tabular-nums">{c.value}</div>
            <div className="mt-1 text-[10px] text-muted-foreground">{c.label}</div>
          </div>
        ))}
      </div>
      <div className="mt-4">
        <div className="mb-2 text-[11px] text-muted-foreground">خالص درآمد ماهانه (۶ ماه اخیر بر اساس تاریخ ورود)</div>
        <div className="flex h-24 items-end gap-2" dir="ltr">
          {earnings.monthly.map((m) => (
            <div key={m.month} className="flex flex-1 flex-col items-center gap-1">
              <div
                className="w-full rounded-t bg-primary/80"
                style={{ height: `${Math.max(4, Math.round((m.payout / maxPayout) * 72))}px` }}
                title={`${m.month}: ${money(m.payout)} تومان — ${faNum(m.bookings)} رزرو`}
              />
              <span className="text-[9px] text-muted-foreground">{m.month.slice(5)}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">
        «درآمد خالص» = مجموع سهم میزبان از رزروهای تأییدشده و تکمیل‌شده پس از کسر کمیسیون؛ برآورد آینده یا عدد جعلی در این داشبورد وجود ندارد.
      </p>
    </div>
  );
}
