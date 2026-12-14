"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { shouldScrollToTopOnListingStepChange } from "@/lib/listingStepScroll";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, uploadImage, uploadVideo, deleteUpload, type Lookups, type PropertyDetailT, type RegionsTree, type RegionNodeT } from "@/lib/api";
import { MAX_PROPERTY_VIDEOS, parseStoredPropertyVideos, type PropertyVideo } from "@/lib/propertyVideos";
import { Link, navigate } from "@/lib/router";
import { useAuth } from "@/lib/store";
import { useSeo } from "@/lib/seo";
import { setSupportContext, clearSupportContext } from "@/lib/support-context";
import { faNum, currentJalaliYear, BRAND, TRANSACTION_TYPE_LABELS, PROPERTY_TYPE_LABELS, DOCUMENT_STATUS_LABELS, CONTACT_PREF_LABELS, priceLine, shortMoney } from "@/lib/fa";
import { MapView } from "@/components/site/MapView";
import { RegionCombobox, type RegionOption } from "@/components/site/RegionCombobox";
import { CurrencyInput } from "@/components/site/CurrencyInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { EmptyState } from "@/components/site/misc";
import { toast } from "sonner";
import {
  ChevronLeft, ChevronRight, Check, Save, Send, Loader2, ImagePlus,
  Star, Trash2, ArrowUp, ArrowDown, MapPin, CheckCircle2,
  Film, UploadCloud, RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = ["اطلاعات پایه", "مشخصات ملک", "اطلاعات مالی", "موقعیت مکانی", "تصاویر و رسانه", "تماس و ثبت"];

const LISTING_DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function localDraftMediaUrls(form: Partial<FormState> | undefined): string[] {
  if (!form) return [];
  const values = [
    ...(Array.isArray(form.images) ? form.images : []),
    ...(Array.isArray(form.videos) ? form.videos.flatMap((video) => [video.url, video.posterUrl ?? ""]) : []),
    form.tourUrl ?? "",
  ];
  return [...new Set(values.filter((url): url is string => typeof url === "string" && url.startsWith("/api/files/")))];
}

type FormState = {
  title: string; type: string; transactionType: string; description: string;
  landArea: string; buildArea: string; bedrooms: string; bathrooms: string;
  floors: string; buildYear: string; documentStatus: string; amenities: string[]; amenitiesExtra: string;
  salePrice: string; rahnAmount: string; rentAmount: string; negotiable: boolean; paymentTerms: string;
  provinceId: string; countyId: string; cityRegionId: string; cityId: string; areaId: string;
  regionId: string; regionName: string; regionSlug: string; regionLat: number | null; regionLng: number | null;
  address: string; lat: number | null; lng: number | null;
  images: string[]; mainImage: number; videos: PropertyVideo[]; tourUrl: string;
  contactName: string; contactPhone: string; contactPreference: string;
};

function normalizeAdministrativeNameForForm(value: string) {
  return value
    .replace(/^استان\s*/, "")
    .replace(/^شهرستان\s*/, "")
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa");
}

const initialForm: FormState = {
  title: "", type: "VILLA", transactionType: "SALE", description: "",
  landArea: "", buildArea: "", bedrooms: "2", bathrooms: "1", floors: "1",
  buildYear: "", documentStatus: "MALIKI", amenities: [], amenitiesExtra: "",
  salePrice: "", rahnAmount: "", rentAmount: "", negotiable: false, paymentTerms: "",
  provinceId: "", countyId: "", cityRegionId: "", cityId: "", areaId: "",
  regionId: "", regionName: "", regionSlug: "", regionLat: null, regionLng: null,
  address: "", lat: null, lng: null,
  images: [], mainImage: 0, videos: [], tourUrl: "",
  contactName: "", contactPhone: "", contactPreference: "BOTH",
};

export function ListingForm({ editId }: { editId?: string }) {
  const { me, loading, openAuth } = useAuth();
  const isAdminEditor = !!me && (me.role === "ADMIN" || me.role === "SUPER_ADMIN");
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const previousStepRef = useRef<number | null>(null);

  // A step replaces a large section of the form. Explicitly reset the page
  // scroll after the new step has rendered so browser scroll anchoring cannot
  // leave the user midway down the previous step.
  useEffect(() => {
    const previousStep = previousStepRef.current;
    previousStepRef.current = step;
    if (!shouldScrollToTopOnListingStepChange(previousStep, step)) return;

    const frame = window.requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({
        top: 0,
        left: 0,
        behavior: reducedMotion ? "auto" : "smooth",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [step]);
  // Let support staff see which real listing workflow step the visitor is on.
  useEffect(() => {
    setSupportContext({
      type: "LISTING_FLOW",
      id: editId,
      step: STEPS[step],
      url: editId ? `/new-listing/${editId}` : "/new-listing",
    });
    return () => clearSupportContext();
  }, [editId, step]);
  const [form, setForm] = useState<FormState>(initialForm);
  const [busy, setBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [videoPct, setVideoPct] = useState<number | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [externalVideoUrl, setExternalVideoUrl] = useState("");
  const [editStatus, setEditStatus] = useState<string | null>(null);
  const [editLoadFailed, setEditLoadFailed] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [draftRecovered, setDraftRecovered] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);

  // Keep drafts isolated per account and per listing. Uploaded media URLs are
  // persisted with the form so a refresh does not lose completed uploads.
  const draftKey = me?.id
    ? `villasento:listing-draft:v1:${me.id}:${editId ?? "new"}`
    : null;

  useSeo({ title: editId ? "ویرایش آگهی | ویلاسنتو" : `ثبت آگهی ملک | ${BRAND}`, path: "/new-listing", noIndex: true });

  const { data: lookups, isError: lookupsError } = useQuery({
    queryKey: ["lookups"],
    queryFn: () => api.get<Lookups>("/api/lookups"),
    staleTime: 10 * 60 * 1000,
  });

  // real region tree from the database (hierarchical location picker)
  const { data: regionsData, isError: regionsError, isLoading: regionsLoading, refetch: refetchRegions } = useQuery({
    queryKey: ["regions-tree"],
    queryFn: () => api.get<RegionsTree>("/api/regions"),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
  const regionProvinces = (regionsData?.tree ?? []).filter((r) => r.type === "PROVINCE");
  const regionProvince = regionProvinces.find((p) => p.id === form.provinceId) ?? null;
  const regionCounties = regionProvince?.children.filter((region) => region.type === "COUNTY") ?? [];
  const regionCounty = regionCounties.find((region) => region.id === form.countyId) ?? null;
  // New listings start in the site's primary market. Resolve the default
  // road together with its actual Province, County and City ancestors.
  useEffect(() => {
    if (!regionsData?.tree?.length || editId) return;
    setForm((current) => {
      if (current.provinceId || current.countyId || current.cityRegionId || current.regionId) return current;
      const findById = (nodes: RegionNodeT[], id: string): RegionNodeT | null => {
        for (const node of nodes) {
          if (node.id === id) return node;
          const found = findById(node.children ?? [], id);
          if (found) return found;
        }
        return null;
      };
      const findByName = (nodes: RegionNodeT[], predicate: (node: RegionNodeT) => boolean): RegionNodeT | null => {
        for (const node of nodes) {
          if (predicate(node)) return node;
          const found = findByName(node.children ?? [], predicate);
          if (found) return found;
        }
        return null;
      };
      const corridor = findByName(regionsData.tree, (node) => node.nameEn === "santoo-road");
      if (corridor) {
        const path: RegionNodeT[] = [];
        let currentNode: RegionNodeT | null = corridor;
        while (currentNode && path.length < 12) {
          path.unshift(currentNode);
          currentNode = currentNode.parentId ? findById(regionsData.tree, currentNode.parentId) : null;
        }
        const province = path.find((node) => node.type === "PROVINCE");
        const county = path.find((node) => node.type === "COUNTY");
        const cityNode = path.find((node) => node.type === "CITY");
        const linkedCityNode = cityNode ?? (corridor.legacyCityId
          ? findByName(regionsData.tree, (node) => node.type === "CITY" && node.legacyCityId === corridor.legacyCityId)
          : null);
        return {
          ...current,
          provinceId: province?.id ?? "",
          countyId: county?.id ?? "",
          cityRegionId: linkedCityNode?.id ?? "",
          cityId: linkedCityNode?.legacyCityId ?? corridor.legacyCityId ?? "",
          ...(linkedCityNode ? { regionId: corridor.id } : {}),
          regionName: corridor.name,
          regionSlug: corridor.nameEn,
          regionLat: corridor.lat,
          regionLng: corridor.lng,
        };
      }
      const province = regionsData.tree.find((node) =>
        node.type === "PROVINCE" && normalizeAdministrativeNameForForm(node.name) === "خراسان رضوی"
      );
      const county = province?.children.find((node) =>
        node.type === "COUNTY" && normalizeAdministrativeNameForForm(node.name) === "مشهد"
      );
      return province ? { ...current, provinceId: province.id, countyId: county?.id ?? "" } : current;
    });
  }, [regionsData, editId]);


  // ── region picker helpers (flat index over the real tree) ──
  const flatRegions = useMemo(() => {
    const flat: RegionNodeT[] = [];
    const walk = (nodes: RegionNodeT[]) => nodes.forEach((n) => { flat.push(n); walk(n.children); });
    walk(regionsData?.tree ?? []);
    return flat;
  }, [regionsData]);

  const nodeToOption = (r: RegionNodeT): RegionOption => ({
    id: r.id, name: r.name, nameEn: r.nameEn, typeLabel: r.typeLabel, path: r.path,
    lat: r.lat, lng: r.lng, geoStatus: r.geoStatus, legacyCityId: r.legacyCityId,
  });

  const regionNode = flatRegions.find((r) => r.id === form.regionId) ?? null;
  const regionSel: RegionOption | null = regionNode
    ? nodeToOption(regionNode)
    : form.regionId
      ? { id: form.regionId, name: form.regionName, nameEn: form.regionSlug, typeLabel: "", path: "", lat: form.regionLat, lng: form.regionLng, geoStatus: "VERIFIED" }
      : null;
  const regionSubs = regionNode?.children ?? [];
  const cityRegionNode = flatRegions.find((node) => node.id === form.cityRegionId && node.type === "CITY") ?? null;
  const cityRegionSel: RegionOption | null = cityRegionNode ? nodeToOption(cityRegionNode) : null;

  const pickCityRegion = (option: RegionOption | null) => {
    const node = option ? flatRegions.find((item) => item.id === option.id && item.type === "CITY") : null;
    if (!node) {
      setForm((current) => ({
        ...current,
        cityRegionId: "",
        cityId: "",
        regionId: "",
        regionName: "",
        regionSlug: "",
        regionLat: null,
        regionLng: null,
        areaId: "",
      }));
      return;
    }
    const ancestors: RegionNodeT[] = [];
    let parentId = node.parentId;
    while (parentId && ancestors.length < 12) {
      const parent = flatRegions.find((item) => item.id === parentId);
      if (!parent) break;
      ancestors.push(parent);
      parentId = parent.parentId;
    }
    const provinceNode = ancestors.find((item) => item.type === "PROVINCE");
    const countyNode = ancestors.find((item) => item.type === "COUNTY");
    setForm((current) => ({
      ...current,
      provinceId: provinceNode?.id ?? current.provinceId,
      countyId: countyNode?.id ?? current.countyId,
      cityRegionId: node.id,
      cityId: node.legacyCityId ?? "",
      regionId: "",
      regionName: "",
      regionSlug: "",
      regionLat: null,
      regionLng: null,
      areaId: "",
    }));
  };

  const pickRegion = (r: RegionOption | null) => {
    if (!r) {
      setForm((f) => ({ ...f, regionId: "", regionName: "", regionSlug: "", regionLat: null, regionLng: null, areaId: "" }));
      return;
    }
    const node = flatRegions.find((x) => x.id === r.id);
    if (node) {
      const ancestors: RegionNodeT[] = [node];
      let parentId = node.parentId;
      while (parentId && ancestors.length < 12) {
        const parent = flatRegions.find((item) => item.id === parentId);
        if (!parent) break;
        ancestors.push(parent);
        parentId = parent.parentId;
      }
      const provinceNode = ancestors.find((item) => item.type === "PROVINCE");
      const countyNode = ancestors.find((item) => item.type === "COUNTY");
      const cityNode = ancestors.find((item) => item.type === "CITY");
      setForm((f) => ({
        ...f,
        regionId: r.id, regionName: r.name, regionSlug: r.nameEn, regionLat: r.lat, regionLng: r.lng,
        provinceId: provinceNode?.id ?? f.provinceId,
        countyId: countyNode?.id ?? f.countyId,
        cityRegionId: cityNode?.id ?? f.cityRegionId,
        // Preserve the historic City link for existing filters and listings.
        cityId: r.legacyCityId ?? cityNode?.legacyCityId ?? f.cityId,
        areaId: "",
      }));
    } else {
      setForm((f) => ({ ...f, regionId: r.id, regionName: r.name, regionSlug: r.nameEn, regionLat: r.lat, regionLng: r.lng, cityId: r.legacyCityId ?? f.cityId, areaId: "" }));
    }
  };

  // Fetch the existing listing once, after authentication is ready.
  const editQuery = useQuery({
    queryKey: ["property-edit", editId],
    queryFn: () => api.get<PropertyDetailT>(`/api/properties/${editId}`),
    enabled: !!editId && !!me && !loading,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!editId || !me || loading || draftLoaded) return;
    if (editQuery.isError) {
      setEditLoadFailed(true);
      setDraftLoaded(true);
      return;
    }
    const p = editQuery.data;
    if (!p) return;
    if (!lookups && !lookupsError) return;
    if (!regionsData && !regionsError) return;

    const province = lookups?.provinces.find((x) => x.cities.some((cityItem) => cityItem.name === p.city));
    const city = province?.cities.find((cityItem) => cityItem.name === p.city);
    const storedRegionNode = flatRegions.find((node) => node.id === p.region?.id) ?? null;
    const storedPath: RegionNodeT[] = [];
    let pathNode: RegionNodeT | null = storedRegionNode;
    while (pathNode && storedPath.length < 12) {
      storedPath.push(pathNode);
      pathNode = pathNode.parentId ? flatRegions.find((node) => node.id === pathNode!.parentId) ?? null : null;
    }
    const storedCityNode = storedPath.find((node) => node.type === "CITY")
      ?? flatRegions.find((node) => node.type === "CITY" && city && node.legacyCityId === city.id)
      ?? null;
    const storedProvinceNode = storedPath.find((node) => node.type === "PROVINCE")
      ?? flatRegions.find((node) => node.type === "PROVINCE" && province && normalizeAdministrativeNameForForm(node.name) === normalizeAdministrativeNameForForm(province.name))
      ?? null;
    const storedCountyNode = storedPath.find((node) => node.type === "COUNTY") ?? null;
    setEditStatus(p.status);
    setForm((f) => ({
      ...f,
      title: p.title, type: p.type, transactionType: p.transactionType, description: p.description,
      landArea: p.landArea?.toString() ?? "", buildArea: p.buildArea?.toString() ?? "",
      bedrooms: String(p.bedrooms), bathrooms: String(p.bathrooms), floors: String(p.floors),
      buildYear: p.buildYear?.toString() ?? "", documentStatus: p.documentStatus,
      amenities: p.allAmenities.map((a) => a.key), amenitiesExtra: p.amenitiesExtra.join("، "),
      salePrice: p.salePrice?.toString() ?? "", rahnAmount: p.rahnAmount?.toString() ?? "", rentAmount: p.rentAmount?.toString() ?? "",
      negotiable: p.negotiable, paymentTerms: p.paymentTerms ?? "",
      provinceId: storedProvinceNode?.id ?? "", countyId: storedCountyNode?.id ?? "",
      cityRegionId: storedCityNode?.id ?? "", cityId: city?.id ?? storedCityNode?.legacyCityId ?? "",
      regionId: p.region?.id ?? "", regionName: p.region?.name ?? "", regionSlug: p.region?.nameEn ?? "",
      regionLat: p.region?.lat ?? null, regionLng: p.region?.lng ?? null,
      address: p.address ?? "",
      lat: p.lat, lng: p.lng, images: p.images, mainImage: 0,
      videos: p.videos?.length
        ? p.videos
        : parseStoredPropertyVideos(p.videoUrl, p.videoPosterUrl),
      tourUrl: p.tourUrl ?? "",
      contactName: isAdminEditor ? (p.adminEditableContactName ?? "") : p.owner.name,
      contactPhone: isAdminEditor ? (p.adminEditableContactPhone ?? "") : "",
      contactPreference: p.contactPreference ?? "BOTH",
    }));
    setDraftLoaded(true);
  }, [editId, me?.id, isAdminEditor, loading, draftLoaded, editQuery.data, editQuery.isError, lookups, lookupsError, regionsData, regionsError, flatRegions]);

  // Restore the locally saved draft only after the server listing has been
  // loaded (when editing), so local unsaved changes take precedence.
  useEffect(() => {
    if (loading) return;
    if (!me) {
      setDraftReady(true);
      return;
    }
    if (!draftKey || (editId && !draftLoaded)) return;

    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) {
        const saved = JSON.parse(raw) as {
          version?: number;
          step?: number;
          savedAt?: number;
          form?: Partial<FormState> & { videoUrl?: string; videoPosterUrl?: string };
        };
        if (saved.savedAt && Date.now() - saved.savedAt > LISTING_DRAFT_TTL_MS) {
          window.localStorage.removeItem(draftKey);
          const staleMedia = localDraftMediaUrls(saved.form);
          if (staleMedia.length) void Promise.allSettled(staleMedia.map((url) => deleteUpload(url)));
        } else if (saved.version === 1 && saved.form && typeof saved.form === "object") {
          const {
            videoUrl: legacyVideoUrl,
            videoPosterUrl: legacyVideoPosterUrl,
            ...savedForm
          } = saved.form;
          const restoredVideos = Array.isArray(savedForm.videos)
            ? savedForm.videos
            : legacyVideoUrl
              ? [{ url: legacyVideoUrl, posterUrl: legacyVideoPosterUrl || null }]
              : [];
          setForm((current) => ({ ...current, ...savedForm, videos: restoredVideos }));
          if (Number.isInteger(saved.step)) {
            setStep(Math.min(STEPS.length - 1, Math.max(0, saved.step as number)));
          }
          setDraftRecovered(true);
        }
      }
    } catch {
      // Storage can be disabled or contain an older/corrupt value. The form
      // remains usable and server-loaded values are left intact.
    } finally {
      setDraftReady(true);
    }
  }, [loading, me?.id, draftKey, editId, draftLoaded]);

  // Debounced local autosave plus a synchronous pagehide flush for refresh,
  // tab close, or accidental navigation. This stores form data and uploaded
  // file URLs, never the raw File bytes.
  useEffect(() => {
    if (!draftReady || !draftKey) return;

    const saveDraft = () => {
      try {
        window.localStorage.setItem(
          draftKey,
          JSON.stringify({ version: 1, savedAt: Date.now(), step, form }),
        );
        setDraftSaved(true);
      } catch {
        setDraftSaved(false);
        // Keep the listing workflow functional when browser storage is full
        // or unavailable.
      }
    };

    const timeout = window.setTimeout(saveDraft, 250);
    window.addEventListener("pagehide", saveDraft);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", saveDraft);
    };
  }, [draftReady, draftKey, step, form]);

  // auth guard
  useEffect(() => {
    if (!loading && !me) openAuth("برای ثبت آگهی ابتدا وارد حساب شوید");
  }, [loading, me, openAuth]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const discardLocalDraft = async () => {
    if (!window.confirm("پیش‌نویس محلی و تغییرات ذخیره‌نشده حذف شوند؟ رسانه‌های متصل به آگهی‌های ثبت‌شده حذف نخواهند شد.")) return;
    if (draftKey) {
      try { window.localStorage.removeItem(draftKey); } catch { /* storage is optional */ }
    }
    const media = localDraftMediaUrls(form);
    if (media.length) await Promise.allSettled(media.map((url) => deleteUpload(url)));
    setDraftRecovered(false);
    setDraftSaved(false);
    if (editId) {
      // Re-read the canonical server record after removing unsaved local edits.
      window.location.reload();
      return;
    }
    setForm(initialForm);
    setStep(0);
    toast.success("پیش‌نویس حذف شد");
  };

  const tt = form.transactionType;
  const legacyProvinceForCity = lookups?.provinces.find((item) => item.cities.some((cityItem) => cityItem.id === form.cityId));
  const province = regionProvinces.find((item) => item.id === form.provinceId) ?? legacyProvinceForCity;
  const city = cityRegionNode ?? legacyProvinceForCity?.cities.find((item) => item.id === form.cityId);

  const validateStep = (stepIndex: number): string | null => {
    switch (stepIndex) {
      case 0:
        if (form.title.trim().length < 8) return "عنوان آگهی باید حداقل ۸ نویسه باشد";
        if (!form.type) return "نوع ملک را انتخاب کنید";
        if (!form.transactionType) return "نوع معامله را انتخاب کنید";
        if (form.description.trim().length < 30) return "توضیحات آگهی باید حداقل ۳۰ نویسه باشد";
        return null;
      case 2:
        if (tt === "SALE" && !(Number(form.salePrice) > 0)) return "قیمت فروش را وارد کنید";
        if (tt === "RAHN" && !(Number(form.rahnAmount) > 0)) return "مبلغ رهن را وارد کنید";
        if (tt === "RAHN_RENT" && (!(Number(form.rahnAmount) > 0) || !(Number(form.rentAmount) > 0))) return "مبلغ رهن و اجاره را وارد کنید";
        if (tt === "RENT" && !(Number(form.rentAmount) > 0)) return "مبلغ اجاره ماهانه را وارد کنید";
        return null;
      case 3:
        if (!form.provinceId && !editId) return "ابتدا استان را انتخاب کنید";
        return form.cityRegionId || form.cityId ? null : "شهر مربوط به استان انتخاب‌شده را انتخاب کنید";
      case 4:
        if (uploadPct != null || videoPct != null) return "تا پایان بارگذاری رسانه‌ها صبر کنید";
        return form.images.length > 0 ? null : "حداقل یک تصویر واقعی برای آگهی اضافه کنید";
      case 5:
        if (form.contactName.trim().length < 2) return "نام ثبت‌کننده را وارد کنید";
        return form.contactPhone.trim() || me?.phone ? null : "شماره تماس را وارد کنید";
      default:
        return null;
    }
  };

  const stepValidationError = validateStep(step);
  const canNext = !stepValidationError;

  const persist = async (submit: boolean) => {
    if (busy) return;
    if (submit) {
      const invalid = [0, 2, 3, 4, 5]
        .map((stepIndex) => ({ stepIndex, error: validateStep(stepIndex) }))
        .find((item) => item.error);
      if (invalid?.error) {
        setStep(invalid.stepIndex);
        toast.error(invalid.error);
        return;
      }
    }
    setBusy(true);
    try {
      const payload = {
        title: form.title.trim(),
        type: form.type,
        transactionType: form.transactionType,
        description: form.description.trim(),
        // Send explicit empty strings as well: PATCH must be able to clear
        // a previous region/city when the user changes the location hierarchy.
        regionId: form.regionId,
        provinceRegionId: form.provinceId,
        cityRegionId: form.cityRegionId,
        cityId: form.cityId,
        areaId: form.areaId,
        address: form.address,
        lat: form.lat,
        lng: form.lng,
        landArea: form.landArea ? Number(form.landArea) : undefined,
        buildArea: form.buildArea ? Number(form.buildArea) : undefined,
        bedrooms: form.bedrooms ? Number(form.bedrooms) : 0,
        bathrooms: form.bathrooms ? Number(form.bathrooms) : 1,
        floors: form.floors ? Number(form.floors) : 1,
        buildYear: form.buildYear ? Number(form.buildYear) : undefined,
        documentStatus: form.documentStatus,
        amenitiesExtra: form.amenitiesExtra,
        salePrice: form.salePrice ? Number(form.salePrice) : undefined,
        rahnAmount: form.rahnAmount ? Number(form.rahnAmount) : undefined,
        rentAmount: form.rentAmount ? Number(form.rentAmount) : undefined,
        negotiable: form.negotiable,
        paymentTerms: form.paymentTerms || undefined,
        videos: form.videos,
        tourUrl: form.tourUrl || undefined,
        contactName: form.contactName || undefined,
        // Admin edit mode must preserve or intentionally edit the listing's saved
        // contact phone; never substitute the administrator's account phone.
        contactPhone: isAdminEditor ? form.contactPhone : form.contactPhone || me?.phone,
        contactPreference: form.contactPreference,
        images: form.images,
        amenityKeys: form.amenities,
        submit,
      };
      if (editId) {
        await api.patch(`/api/properties/${editId}`, payload);
        toast.success(submit ? "آگهی برای بررسی مجدد ارسال شد" : editStatus === "PUBLISHED" ? "تغییرات آگهی منتشرشده ذخیره شد" : "تغییرات ذخیره شد");
      } else if (submit) {
        await api.post("/api/properties", payload);
        toast.success("آگهی ثبت شد و پس از تأیید کارشناسان منتشر می‌شود", { duration: 6000 });
      } else {
        await api.post("/api/properties", payload);
        toast.success("پیش‌نویس آگهی ذخیره شد؛ از پنل کاربری می‌توانید ادامه دهید");
      }
      // The server now owns the saved draft/listing; remove the browser copy.
      if (draftKey) {
        try { window.localStorage.removeItem(draftKey); } catch { /* storage is optional */ }
      }
      setDraftRecovered(false);
      setDraftSaved(false);
      qc.invalidateQueries({ queryKey: ["my-listings"] });
      navigate(isAdminEditor ? "/admin/listings" : "/account/listings");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const configuredImageMaxMB = Number(lookups?.uploadLimits?.imageMaxMB ?? 5);
    const maxMB = Number.isFinite(configuredImageMaxMB) && configuredImageMaxMB > 0
      ? configuredImageMaxMB
      : 5;
    for (const f of Array.from(files).slice(0, 12 - form.images.length)) {
      const supportedMime = ["image/jpeg", "image/png", "image/webp"].includes((f.type || "").toLowerCase());
      const genericMime = !f.type || f.type === "application/octet-stream";
      const supportedExtension = /\\.(jpe?g|png|webp)$/i.test(f.name);
      if (!supportedMime && !(genericMime && supportedExtension)) {
        toast.error(`«${f.name}»: فرمت باید JPG، PNG یا WebP باشد`);
        continue;
      }
      if (f.size > maxMB * 1024 * 1024) {
        toast.error(`«${f.name}»: حجم بیش از ${faNum(maxMB)} مگابایت`);
        continue;
      }
      try {
        setUploadPct(1);
        const res = await uploadImage(f, (pct) => setUploadPct(Math.max(1, pct)), "listings");
        setForm((fr) => ({ ...fr, images: [...fr.images, res.url] }));
        toast.success(`«${f.name}» آپلود شد`);
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setUploadPct(null);
      }
    }
  };


  // ── video: pick → local preview + poster capture → upload with progress ──
  const videoMaxMB = (lookups as (Lookups & { uploadLimits?: { videoMaxMB: number } }) | undefined)?.uploadLimits?.videoMaxMB ?? 50;

  const capturePoster = (file: File): Promise<string | null> =>
    new Promise((resolve) => {
      try {
        const url = URL.createObjectURL(file);
        const v = document.createElement("video");
        v.preload = "metadata"; v.muted = true;
        v.src = url;
        const cleanup = () => URL.revokeObjectURL(url);
        v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 3); };
        v.onseeked = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = v.videoWidth; canvas.height = v.videoHeight;
            canvas.getContext("2d")?.drawImage(v, 0, 0);
            canvas.toBlob(async (blob) => {
              cleanup();
              if (!blob) return resolve(null);
              try {
                const res = await uploadImage(new File([blob], "poster.webp", { type: "image/webp" }), undefined, "posters");
                resolve(res.url);
              } catch { resolve(null); }
            }, "image/webp", 0.8);
          } catch { cleanup(); resolve(null); }
        };
        v.onerror = () => { cleanup(); resolve(null); };
      } catch { resolve(null); }
    });

  const uploadVideoFile = async (file: File): Promise<boolean> => {
    setVideoError(null);
    setVideoFile(file);
    setVideoPct(1);
    try {
      const posterUrl = await capturePoster(file);
      const res = await uploadVideo(file, (pct) => setVideoPct(Math.max(1, pct)), "videos");
      setForm((current) => {
        if (current.videos.length >= MAX_PROPERTY_VIDEOS) return current;
        return { ...current, videos: [...current.videos, { url: res.url, posterUrl }] };
      });
      setVideoPct(null);
      setVideoFile(null);
      toast.success("ویدیو با موفقیت بارگذاری شد");
      return true;
    } catch (e) {
      setVideoPct(null);
      setVideoError((e as Error).message || "آپلود ویدیو ناموفق بود");
      return false;
    }
  };

  const handleVideoFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const selected = Array.from(files);
    let remaining = MAX_PROPERTY_VIDEOS - form.videos.length;
    if (remaining <= 0) {
      toast.error(`حداکثر ${faNum(MAX_PROPERTY_VIDEOS)} ویدیو برای هر آگهی مجاز است`);
      return;
    }
    if (selected.length > remaining) {
      toast.warning(`فقط ${faNum(remaining)} ویدیو از فایل‌های انتخابی قابل افزودن است`);
    }
    for (const file of selected) {
      if (remaining <= 0) break;
      const supportedMime = ["video/mp4", "video/webm"].includes((file.type || "").toLowerCase());
      const supportedExtension = /\.(mp4|webm)$/i.test(file.name);
      if (!supportedMime && !supportedExtension) {
        toast.error(`«${file.name}»: فرمت ویدیو باید MP4 یا WebM باشد`);
        continue;
      }
      if (file.size < 1024 || file.size > videoMaxMB * 1024 * 1024) {
        toast.error(`«${file.name}»: حجم ویدیو باید بین ۱ کیلوبایت و ${faNum(videoMaxMB)} مگابایت باشد`);
        continue;
      }
      const uploaded = await uploadVideoFile(file);
      if (uploaded) remaining -= 1;
      else break;
    }
  };

  const removeVideo = (index: number) => {
    setForm((current) => ({
      ...current,
      videos: current.videos.filter((_, videoIndex) => videoIndex !== index),
    }));
    toast.success("ویدیو از فهرست آگهی حذف شد؛ پس از ذخیره تغییرات اعمال می‌شود");
  };

  const addExternalVideo = () => {
    const value = externalVideoUrl.trim();
    if (!value) return;
    if (form.videos.length >= MAX_PROPERTY_VIDEOS) {
      toast.error(`حداکثر ${faNum(MAX_PROPERTY_VIDEOS)} ویدیو برای هر آگهی مجاز است`);
      return;
    }
    try {
      const parsed = new URL(value);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("invalid protocol");
      if (form.videos.some((video) => video.url === value)) {
        toast.info("این ویدیو قبلاً اضافه شده است");
        return;
      }
      setForm((current) => ({
        ...current,
        videos: [...current.videos, { url: value, posterUrl: null }],
      }));
      setExternalVideoUrl("");
    } catch {
      toast.error("لطفاً نشانی کامل و معتبر با https:// وارد کنید");
    }
  };

  if (!loading && !me) {
    return (
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <EmptyState icon={<Save className="h-12 w-12" />} title="ورود لازم است" desc="برای ثبت آگهی ابتدا وارد حساب کاربری شوید." action={<Button onClick={() => openAuth("برای ثبت آگهی وارد حساب شوید")}>ورود / ثبت‌نام</Button>} />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-3 py-4 sm:px-4 sm:py-8 overflow-x-clip pb-28 sm:pb-8">
      {editId && editLoadFailed ? (
        <div className="py-16">
          <EmptyState
            icon={<Save className="h-10 w-10" />}
            title="آگهی برای ویرایش در دسترس نیست"
            desc="ممکن است آگهی حذف شده باشد یا دسترسی ویرایش آن برای حساب شما وجود نداشته باشد."
            action={<Button variant="outline" onClick={() => navigate(isAdminEditor ? "/admin/listings" : "/account/listings")}>{isAdminEditor ? "بازگشت به مدیریت آگهی‌ها" : "بازگشت به آگهی‌های من"}</Button>}
          />
        </div>
      ) : editId && !draftLoaded ? (
        <div className="space-y-4 py-10" aria-live="polite">
          <div className="h-6 w-40 rounded bg-muted animate-pulse" />
          <div className="h-24 rounded-2xl bg-muted animate-pulse" />
          <div className="h-72 rounded-2xl bg-muted animate-pulse" />
          <p className="text-center text-xs text-muted-foreground">در حال دریافت اطلاعات آگهی…</p>
        </div>
      ) : (
      <>
      <div className="mb-4 sm:mb-6">
        <h1 className="text-lg sm:text-xl font-black">{editId ? "ویرایش آگهی" : "ثبت آگهی ملک"}</h1>
        <p className="text-xs text-muted-foreground mt-1.5 leading-5">
          آگهی پس از ثبت، توسط کارشناسان {BRAND} بررسی و حداکثر ظرف ۲۴ ساعت منتشر می‌شود. اعتبار هر آگهی {faNum(60)} روز است.
        </p>
        {isAdminEditor && editId && (
          <p className="mt-3 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-6 text-primary">
            ویرایش مدیریتی: امکان اصلاح اطلاعات، تصاویر، ویدیوها و اطلاعات تماس وجود دارد. وضعیت فعلی آگهی هنگام ذخیره حفظ می‌شود؛ مگر اینکه آن را برای بررسی مجدد ارسال کنید.
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground">
            اطلاعات فرم به‌صورت خودکار و مخصوص حساب شما روی همین دستگاه ذخیره می‌شود.
            {draftSaved && <span className="font-bold text-teal-700"> پیش‌نویس ذخیره شد.</span>}
            {!draftSaved && <span> ذخیره خودکار فعال است.</span>}
            {draftRecovered && <span className="font-bold text-teal-700"> پیش‌نویس قبلی بازیابی شد.</span>}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void discardLocalDraft()} disabled={busy}>
            <RotateCcw className="ml-1 h-3.5 w-3.5" /> حذف پیش‌نویس
          </Button>
        </div>
      </div>

      {/* stepper */}
      <div className="mb-4 rounded-2xl border bg-muted/30 p-2 sm:p-3"><div className="flex items-center justify-between gap-2 px-1 pb-2"><span className="text-xs font-black">مرحله {faNum(step + 1)} از {faNum(STEPS.length)}</span><span className="text-[10px] text-muted-foreground">{STEPS[step]}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div></div><ol className="flex min-w-0 items-center gap-1 overflow-x-auto pb-2 mb-4 text-xs sm:text-sm scrollbar-none" aria-label="مراحل ثبت آگهی">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={i > step || busy}
              onClick={() => { if (i <= step && !busy) setStep(i); }}
              className={cn(
                "flex min-h-10 items-center gap-1.5 rounded-full px-3 py-2 font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                i === step ? "bg-primary text-primary-foreground" : i < step ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                i <= step ? "cursor-pointer" : "cursor-default"
              )}
              aria-current={i === step ? "step" : undefined}
            >
              <span className={cn("rounded-full w-5 h-5 grid place-items-center text-[10px]", i === step ? "bg-primary-foreground/20" : i < step ? "bg-primary/20" : "bg-background")}>
                {i < step ? <Check className="h-3 w-3" /> : faNum(i + 1)}
              </span>
              {s}
            </button>
            {i < STEPS.length - 1 && <span className="w-3 h-px bg-border" />}
          </li>
        ))}
      </ol>

      <div className="rounded-2xl border bg-card p-3.5 sm:p-5 md:p-7">
        {/* STEP 0 — base */}
        {step === 0 && (
          <div className="space-y-4">
            <Field label="عنوان آگهی" required hint="حداقل ۸ نویسه؛ مثلاً «باغ‌ویلای ۵۰۰ متری لواسان با استخر»">
              <Input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="عنوان جذاب و دقیق بنویسید" maxLength={120} />
            </Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              <Field label="نوع ملک" required>
                <Select value={form.type} onValueChange={(v) => set("type", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(PROPERTY_TYPE_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="نوع معامله" required>
                <Select value={form.transactionType} onValueChange={(v) => set("transactionType", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(TRANSACTION_TYPE_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="توضیحات کامل" required hint="حداقل ۳۰ نویسه — موقعیت، دسترسی، مشخصات ساخت و ویژگی‌های متمایز را بنویسید">
              <Textarea rows={7} value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="توضیحات واقعی و دقیق شانس انتشار و بازدید آگهی را چند برابر می‌کند…" />
            </Field>
          </div>
        )}

        {/* STEP 1 — specs */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
              <Field label="متراژ زمین (متر مربع)">
                <Input inputMode="numeric" dir="ltr" className="text-left" value={form.landArea} onChange={(e) => set("landArea", digits(e.target.value))} />
              </Field>
              <Field label="متراژ زیربنا (متر مربع)">
                <Input inputMode="numeric" dir="ltr" className="text-left" value={form.buildArea} onChange={(e) => set("buildArea", digits(e.target.value))} />
              </Field>
              <Field label="اتاق خواب">
                <Input inputMode="numeric" dir="ltr" className="text-left" value={form.bedrooms} onChange={(e) => set("bedrooms", digits(e.target.value))} />
              </Field>
              <Field label="سرویس بهداشتی">
                <Input inputMode="numeric" dir="ltr" className="text-left" value={form.bathrooms} onChange={(e) => set("bathrooms", digits(e.target.value))} />
              </Field>
              <Field label="تعداد طبقات">
                <Input inputMode="numeric" dir="ltr" className="text-left" value={form.floors} onChange={(e) => set("floors", digits(e.target.value))} />
              </Field>
              <Field label="سال ساخت (شمسی)">
                <Select value={form.buildYear || "none"} onValueChange={(v) => set("buildYear", v === "none" ? "" : v)}>
                  <SelectTrigger><SelectValue placeholder="انتخاب سال" /></SelectTrigger>
                  <SelectContent className="max-h-56">
                    <SelectItem value="none">نامشخص / نوساز</SelectItem>
                    {Array.from({ length: 40 }, (_, i) => currentJalaliYear() - i).map((y) => (
                      <SelectItem key={y} value={String(y)}>{faNum(y)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="وضعیت سند">
              <Select value={form.documentStatus} onValueChange={(v) => set("documentStatus", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(DOCUMENT_STATUS_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="امکانات و ویژگی‌ها">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {lookups?.amenities.map((a) => (
                  <label key={a.key} className="flex items-center gap-1.5 text-xs rounded-lg border p-2.5 cursor-pointer hover:border-primary/40">
                    <Checkbox
                      checked={form.amenities.includes(a.key)}
                      onCheckedChange={(v) => set("amenities", v ? [...form.amenities, a.key] : form.amenities.filter((x) => x !== a.key))}
                      aria-label={a.name}
                    />
                    {a.name}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="امکانات متنی دیگر" hint="با ویرگول جدا کنید؛ مثلاً: برق سه‌فاز، گرمایش از کف">
              <Input value={form.amenitiesExtra} onChange={(e) => set("amenitiesExtra", e.target.value)} />
            </Field>
          </div>
        )}

        {/* STEP 2 — financial */}
        {step === 2 && (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground bg-muted/60 rounded-xl p-3 leading-5">
              فیلدهای مالی متناسب با نوع معامله «{TRANSACTION_TYPE_LABELS[tt]}» نمایش داده می‌شوند. مبالغ به تومان است.
            </p>
            {tt === "SALE" && (
              <Field label="قیمت فروش کل (تومان)" required>
                <CurrencyInput className="text-left font-bold" value={form.salePrice} onValueChange={(value) => set("salePrice", value)} />
                {form.salePrice && <p className="text-xs text-primary font-bold mt-1">{priceLine("SALE", Number(form.salePrice))}</p>}
              </Field>
            )}
            {(tt === "RAHN" || tt === "RAHN_RENT") && (
              <Field label="مبلغ رهن (ودیعه) — تومان" required>
                <CurrencyInput className="text-left font-bold" value={form.rahnAmount} onValueChange={(value) => set("rahnAmount", value)} />
                {form.rahnAmount && <p className="text-xs text-primary font-bold mt-1">{shortMoney(Number(form.rahnAmount))}</p>}
              </Field>
            )}
            {(tt === "RENT" || tt === "RAHN_RENT") && (
              <Field label="اجاره ماهانه — تومان" required={tt === "RENT"}>
                <CurrencyInput className="text-left font-bold" value={form.rentAmount} onValueChange={(value) => set("rentAmount", value)} />
                {form.rentAmount && <p className="text-xs text-primary font-bold mt-1">{shortMoney(Number(form.rentAmount))} در ماه</p>}
              </Field>
            )}
            <label className="flex items-center gap-2 cursor-pointer rounded-xl border p-3.5">
              <Checkbox checked={form.negotiable} onCheckedChange={(v) => set("negotiable", !!v)} aria-label="امکان توافق" />
              <span className="text-sm font-bold">قیمت قابل توافق است</span>
            </label>
            <Field label="شرایط پرداخت" hint="مثلاً: حداقل ۴۰٪ نقد، مابقی تا ۶ ماه">
              <Input value={form.paymentTerms} onChange={(e) => set("paymentTerms", e.target.value)} />
            </Field>
          </div>
        )}

        {/* STEP 3 — location (hierarchical region system, real DB data) */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              <Field label="استان" required>
                <Select
                  value={regionProvince?.id ?? ""}
                  onValueChange={(v) => setForm((f) => ({ ...f, provinceId: v, countyId: "", cityRegionId: "", cityId: "", regionId: "", regionName: "", regionSlug: "", regionLat: null, regionLng: null, areaId: "" }))}
                >
                  <SelectTrigger disabled={regionsLoading || regionsError || regionProvinces.length === 0}><SelectValue placeholder="انتخاب استان" /></SelectTrigger>
                  <SelectContent>
                    {regionProvinces.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="شهرستان" required={regionCounties.length > 0}>
                <Select
                  value={regionCounty?.id ?? ""}
                  disabled={!regionProvince || regionCounties.length === 0}
                  onValueChange={(value) => setForm((current) => ({
                    ...current,
                    countyId: value,
                    cityRegionId: "",
                    cityId: "",
                    regionId: "",
                    regionName: "",
                    regionSlug: "",
                    regionLat: null,
                    regionLng: null,
                    areaId: "",
                  }))}
                >
                  <SelectTrigger><SelectValue placeholder={regionProvince ? (regionCounties.length ? "انتخاب شهرستان" : "برای این استان شهرستان جداگانه ثبت نشده") : "ابتدا استان را انتخاب کنید"} /></SelectTrigger>
                  <SelectContent>
                    {regionCounties.map((county) => <SelectItem key={county.id} value={county.id}>{county.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            {regionsLoading && <p className="text-[11px] text-muted-foreground" role="status">در حال دریافت فهرست استان‌ها…</p>}
            {regionsError && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"><span>دریافت ساختار جغرافیایی ناموفق بود.</span><Button type="button" size="sm" variant="outline" onClick={() => void refetchRegions()}>تلاش مجدد</Button></div>}
            {!regionsLoading && !regionsError && regionsData && regionProvinces.length === 0 && <p className="text-[11px] text-muted-foreground">استان فعالی در ساختار جغرافیایی ثبت نشده است.</p>}

            <Field label="شهر" required>
              <RegionCombobox
                value={cityRegionSel}
                onChange={pickCityRegion}
                provinceId={form.provinceId || undefined}
                parentId={form.countyId || undefined}
                type="CITY"
                disabled={!form.provinceId || (regionCounties.length > 0 && !form.countyId)}
                placeholder={regionCounties.length > 0 ? "ابتدا استان و شهرستان را انتخاب کنید" : "ابتدا استان را انتخاب کنید"}
                emptyHint="در این شهرستان شهر فعالی ثبت نشده است."
              />
              {cityRegionSel?.path && <p className="text-[11px] text-muted-foreground mt-1.5">مسیر انتخاب‌شده: {cityRegionSel.path}</p>}
              {!cityRegionSel && city?.name && <p className="text-[11px] text-muted-foreground mt-1.5">شهر فعلی از اطلاعات قدیمی ملک: {province?.name} ← {city.name}؛ برای تغییر، شهر متناظر را از فهرست مناطق انتخاب کنید.</p>}
            </Field>

            <Field label="منطقه / محدوده (اختیاری)" hint="پس از انتخاب استان و شهر، فقط محدوده‌های ثبت‌شده همان شهر نمایش داده می‌شوند.">
              <RegionCombobox
                value={regionSel}
                onChange={pickRegion}
                provinceId={form.provinceId || undefined}
                cityId={form.cityId || undefined}
                parentId={form.cityRegionId || undefined}
                disabled={!form.cityRegionId && !form.cityId}
                type={["AREA", "ROAD", "VILLAGE", "DEHESTAN", "DISTRICT"]}
                placeholder="جستجوی منطقه در شهر انتخاب‌شده"
                emptyHint="در این شهر منطقه فعالی با این نام ثبت نشده است."
              />
              {regionSel && (
                <p className="text-[11px] text-muted-foreground mt-1.5">محدوده انتخابی: {regionSel.path || regionSel.name}</p>
              )}
            </Field>

            {regionSubs.length > 0 && (
              <Field label="روستا / زیرمجموعه" hint={`زیرمجموعه‌های «${regionSel?.name}» — انتخاب یکی به‌عنوان محدوده دقیق‌تر`}>
                <Select
                  value={form.regionId || "self"}
                  onValueChange={(v) => {
                    if (v === "self") return;
                    const child = regionSubs.find((r) => r.id === v);
                    if (child) pickRegion(nodeToOption(child));
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-56">
                    <SelectItem value="self">همه {regionSel?.name}</SelectItem>
                    {regionSubs.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                        {r.geoStatus === "UNVERIFIED" && <span className="text-[9px] text-amber-700 bg-amber-100 rounded px-1 mr-1">نیازمند بررسی</span>}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            <Field label="آدرس دقیق">
              <Input value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="نشانی کامل ملک" />
            </Field>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <Label className="text-sm font-bold flex items-center gap-1.5"><MapPin className="h-4 w-4 text-primary" /> انتخاب موقعیت روی نقشه</Label>
                {regionSel && regionSel.lat != null && regionSel.lng != null && (
                  <Button
                    type="button" size="sm" variant="outline" className="h-7 text-[11px]"
                    onClick={() => { set("lat", regionSel.lat); set("lng", regionSel.lng); toast.info("موقعیت تقریبی منطقه اعمال شد؛ برای دقت بیشتر نشانگر را روی نقشه جابه‌جا کنید"); }}
                  >
                    استفاده از موقعیت تقریبی «{regionSel.name}»
                  </Button>
                )}
              </div>
              <MapView
                picker
                picked={form.lat != null && form.lng != null ? { lat: form.lat, lng: form.lng } : null}
                onPick={(pos) => setForm((f) => ({ ...f, lat: pos.lat, lng: pos.lng }))}
                height={340}
                center={form.lat != null && form.lng != null ? [form.lat, form.lng] : undefined}
                focus={form.lat == null || form.lng == null
                  ? (form.regionLat != null && form.regionLng != null
                    ? { lat: form.regionLat, lng: form.regionLng, zoom: 14 }
                    : null)
                  : null}
                enableRegionSearch={false}
              />
              {form.lat != null && form.lng != null ? (
                <p className="text-xs text-muted-foreground mt-2">
                  مختصات: <b dir="ltr">{form.lat.toFixed(5)}, {form.lng.toFixed(5)}</b>
                </p>
              ) : (
                <p className="text-xs text-muted-foreground mt-2">موقعیت تقریبی روی نقشه کافی است — نمایش روی نقشه شانس تماس را بالا می‌برد.</p>
              )}
            </div>
          </div>
        )}

        {/* STEP 4 — media */}
        {step === 4 && (
          <div className="space-y-4">
            <div
              className="rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-colors"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}
              role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter") fileRef.current?.click(); }}
              aria-label="بارگذاری تصاویر"
            >
              <ImagePlus className="h-10 w-10 mx-auto text-primary/60" />
              <p className="font-bold text-sm mt-3">تصاویر ملک را بارگذاری کنید</p>
              <p className="text-xs text-muted-foreground mt-1.5 leading-5">
                JPG، PNG یا WebP · حداکثر {faNum(5)} مگابایت هر تصویر · حداکثر {faNum(12)} تصویر
                <br />اولین تصویر به‌عنوان کاور آگهی استفاده می‌شود
              </p>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }} />
            </div>

            {uploadPct != null && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-muted-foreground"><span>در حال آپلود…</span><span>{faNum(uploadPct)}٪</span></div>
                <Progress value={uploadPct} />
              </div>
            )}

            {form.images.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {form.images.map((url, i) => (
                  <div key={url} className={cn("rounded-xl overflow-hidden border-2 bg-card", i === 0 ? "border-primary" : "border-border")}>
                    <div className="relative">
                      <img src={url} alt={`تصویر ${faNum(i + 1)} از آگهی`} loading="lazy" className="aspect-[4/3] w-full object-cover bg-muted" />
                      {i === 0 && (
                        <Badge className="absolute top-2 right-2 bg-primary text-primary-foreground text-[10px] gap-1">
                          <Star className="h-3 w-3" /> کاور اصلی
                        </Badge>
                      )}
                      <Badge variant="secondary" className="absolute top-2 left-2 text-[10px]">
                        تصویر {faNum(i + 1)}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 p-2">
                      <Button
                        type="button" size="sm" variant={i === 0 ? "default" : "outline"}
                        className="h-9 flex-1 text-xs" disabled={i === 0}
                        onClick={() => setForm((current) => ({
                          ...current,
                          images: [current.images[i], ...current.images.filter((_, index) => index !== i)],
                          mainImage: 0,
                        }))}
                      >
                        <Star className="h-3.5 w-3.5" /> {i === 0 ? "کاور اصلی" : "انتخاب کاور"}
                      </Button>
                      <Button
                        type="button" size="icon" variant="outline" className="h-9 w-9"
                        disabled={i === 0}
                        aria-label={`انتقال تصویر ${faNum(i + 1)} به بالا`}
                        onClick={() => setForm((current) => {
                          const images = [...current.images];
                          [images[i - 1], images[i]] = [images[i], images[i - 1]];
                          return { ...current, images, mainImage: 0 };
                        })}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button" size="icon" variant="outline" className="h-9 w-9"
                        disabled={i === form.images.length - 1}
                        aria-label={`انتقال تصویر ${faNum(i + 1)} به پایین`}
                        onClick={() => setForm((current) => {
                          const images = [...current.images];
                          [images[i], images[i + 1]] = [images[i + 1], images[i]];
                          return { ...current, images, mainImage: 0 };
                        })}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button" size="icon" variant="outline" className="h-9 w-9 text-destructive"
                        aria-label={`حذف تصویر ${faNum(i + 1)}`}
                        onClick={() => setConfirmDeleteIdx(i)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-dashed p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Film className="h-4 w-4 text-primary" /> ویدیوهای معرفی ملک
                </div>
                <Badge variant="secondary">{faNum(form.videos.length)} از {faNum(MAX_PROPERTY_VIDEOS)}</Badge>
              </div>
              <p className="text-xs text-muted-foreground leading-5">
                حداکثر {faNum(MAX_PROPERTY_VIDEOS)} ویدیو؛ MP4 یا WebM و حداکثر {faNum(videoMaxMB)} مگابایت برای هر فایل. کاور هر ویدیو در صورت امکان خودکار ساخته می‌شود.
              </p>

              {form.videos.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {form.videos.map((video, index) => (
                    <div key={video.url} className="rounded-xl border bg-card p-2.5 space-y-2">
                      <video
                        src={video.url}
                        poster={video.posterUrl || undefined}
                        controls
                        preload="metadata"
                        playsInline
                        className="w-full max-h-64 rounded-lg bg-black"
                        aria-label={`پیش‌نمایش ویدیوی ${faNum(index + 1)} آگهی`}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold">ویدیوی {faNum(index + 1)}</span>
                        <Button
                          type="button" size="sm" variant="outline"
                          className="h-8 text-xs text-destructive hover:text-destructive"
                          disabled={!!videoPct}
                          onClick={() => removeVideo(index)}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> حذف
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <input
                ref={videoRef} type="file" accept="video/mp4,video/webm" multiple disabled={!!videoPct || form.videos.length >= MAX_PROPERTY_VIDEOS} className="hidden"
                onChange={(e) => { void handleVideoFiles(e.target.files); e.target.value = ""; }}
                aria-hidden="true"
              />
              <Button
                type="button" variant="outline" className="w-full min-h-11"
                onClick={() => videoRef.current?.click()}
                disabled={!!videoPct || form.videos.length >= MAX_PROPERTY_VIDEOS}
              >
                <UploadCloud className="h-4 w-4" />
                {form.videos.length >= MAX_PROPERTY_VIDEOS ? "ظرفیت ویدیو تکمیل است" : "افزودن یک یا چند ویدیو از دستگاه"}
              </Button>

              {videoPct != null && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>در حال بارگذاری {videoFile?.name ?? "ویدیو"}…</span>
                    <span>{faNum(videoPct)}٪</span>
                  </div>
                  <Progress value={videoPct} />
                </div>
              )}

              {videoError && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  <span>{videoError}</span>
                  {videoFile && (
                    <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 text-xs" onClick={() => void uploadVideoFile(videoFile)} disabled={!!videoPct || form.videos.length >= MAX_PROPERTY_VIDEOS}>
                      <RotateCcw className="h-3 w-3" /> تلاش مجدد
                    </Button>
                  )}
                </div>
              )}

              <div className="space-y-2 border-t pt-3">
                <Field label="افزودن ویدیو با لینک مستقیم (اختیاری)" hint="لینک مستقیم فایل ویدیو با پسوند MP4 یا WebM؛ لینک صفحه‌های YouTube و Aparat قابل پخش مستقیم نیست.">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input dir="ltr" className="text-left" value={externalVideoUrl} onChange={(e) => setExternalVideoUrl(e.target.value)} placeholder="https://example.com/video.mp4" disabled={!!videoPct || form.videos.length >= MAX_PROPERTY_VIDEOS} />
                    <Button type="button" variant="secondary" onClick={addExternalVideo} disabled={!!videoPct || !externalVideoUrl.trim() || form.videos.length >= MAX_PROPERTY_VIDEOS}>
                      افزودن لینک
                    </Button>
                  </div>
                </Field>
              </div>
            </div>

            <Field label="لینک تور مجازی ۳۶۰° (اختیاری)">
              <Input dir="ltr" className="text-left" value={form.tourUrl} onChange={(e) => set("tourUrl", e.target.value)} placeholder="https://…" />
            </Field>
          </div>
        )}

        {/* STEP 5 — contact + review */}
        {step === 5 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              <Field label="نام ثبت‌کننده" required>
                <Input value={form.contactName} onChange={(e) => set("contactName", e.target.value)} placeholder={me?.fullName ?? "نام شما"} />
              </Field>
              <Field label="شماره تماس" required>
                <Input inputMode="tel" dir="ltr" className="text-left" value={form.contactPhone} onChange={(e) => set("contactPhone", e.target.value)} placeholder={me?.phone ?? "09xxxxxxxxx"} />
              </Field>
            </div>
            <Field label="روش ارتباطی ترجیحی">
              <Select value={form.contactPreference} onValueChange={(v) => set("contactPreference", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(CONTACT_PREF_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>

            {/* final review */}
            <div className="rounded-xl bg-muted/50 border p-4 text-sm space-y-2">
              <h3 className="font-black text-xs mb-2">بازبینی نهایی اطلاعات</h3>
              <ReviewRow label="عنوان" value={form.title} />
              <ReviewRow label="نوع" value={`${PROPERTY_TYPE_LABELS[form.type] ?? form.type} · ${TRANSACTION_TYPE_LABELS[tt]}`} />
              <ReviewRow label="موقعیت" value={form.regionName ? `${form.regionName}${form.regionSlug ? ` (منطقه تأییدشده ویلاسنتو)` : ""}` : `${province?.name ?? "—"} / ${city?.name ?? "—"}`} />
              <ReviewRow label="قیمت" value={priceLine(tt, form.salePrice ? Number(form.salePrice) : null, form.rahnAmount ? Number(form.rahnAmount) : null, form.rentAmount ? Number(form.rentAmount) : null)} />
              <ReviewRow label="تصاویر" value={`${faNum(form.images.length)} تصویر`} />
              <ReviewRow label="ویدیوها" value={`${faNum(form.videos.length)} ویدیو`} />
            </div>

            {editId && editStatus === "PUBLISHED" ? (
              <div className="space-y-2 pt-2">
                <Button className="w-full sm:w-auto" disabled={busy} onClick={() => persist(false)}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  ذخیره تغییرات آگهی منتشرشده
                </Button>
                <p className="text-[11px] text-muted-foreground">با ذخیره، تغییرات روی همین آگهی اعمال می‌شود و وضعیت انتشار آن حفظ خواهد شد.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2 pt-2">
                <Button variant="outline" disabled={busy} onClick={() => persist(false)}>
                  <Save className="h-4 w-4" /> ذخیره پیش‌نویس / تغییرات
                </Button>
                <Button disabled={busy} onClick={() => persist(true)}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  ثبت و ارسال برای تأیید
                </Button>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
              با ثبت آگهی، صحت اطلاعات و تصاویر را تأیید می‌کنید. آگهی‌های نامعتبر حذف می‌شوند.
            </p>
          </div>
        )}

        {stepValidationError && (
          <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs leading-5 text-destructive">
            {stepValidationError}
          </p>
        )}

        {/* nav buttons */}
        <div className="sticky bottom-0 z-20 -mx-3.5 mt-6 flex items-center justify-between gap-2 border-t bg-card/95 px-3.5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur sm:static sm:mx-0 sm:mt-7 sm:bg-transparent sm:px-0 sm:py-0 sm:pt-5">
          <Button variant="outline" className="min-h-11 flex-1 sm:flex-none" disabled={step === 0 || busy} onClick={() => setStep((s) => Math.max(0, s - 1))}>
            <ChevronRight className="h-4 w-4" /> مرحله قبل
          </Button>
          {step < 5 && (
            <Button className="min-h-11 flex-1 sm:flex-none" disabled={!canNext} onClick={() => setStep((s) => Math.min(5, s + 1))}>
              مرحله بعد <ChevronLeft className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {/* delete-image confirmation */}
      <AlertDialog open={confirmDeleteIdx != null} onOpenChange={(v) => { if (!v) setConfirmDeleteIdx(null); }}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>حذف تصویر</AlertDialogTitle>
            <AlertDialogDescription>
              این تصویر از آگهی حذف می‌شود. پس از ذخیرهٔ تغییرات، حذف قطعی است. آیا مطمئن هستید؟
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => {
                const i = confirmDeleteIdx;
                setConfirmDeleteIdx(null);
                if (i == null) return;
                setForm((f) => ({
                  ...f,
                  images: f.images.filter((_, j) => j !== i),
                  mainImage: 0,
                }));
              }}
            >
              حذف تصویر
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </>
      )}
    </div>
  );
}

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm font-bold">{label} {required && <span className="text-red-500">*</span>}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground leading-5">{hint}</p>}
    </div>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-2 text-xs">
      <span className="text-muted-foreground shrink-0 w-16">{label}:</span>
      <span className="font-bold leading-5">{value || "—"}</span>
    </div>
  );
}

function digits(s: string): string {
  return s.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, "");
}
