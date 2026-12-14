/**
 * Region service — hierarchical geographic scopes for Villasento
 * (جاده سنتو / رضویه / ناظریه / چهارفصل corridor and its villages).
 *
 * Public: active region tree with REAL published-listing counts, search by
 * Persian/English/alternative names, descendant resolution for filters.
 * Admin: CRUD with duplicate prevention + audit logging (server-side authz).
 */
import { db } from "@/lib/db";
import iranAdministrativeDivisions from "@/data/iran-administrative-divisions.json";
import { audit } from "../audit";
import { badRequest, forbidden, notFound } from "../http";
import type { SafeUser } from "../session";
import { isAdmin } from "./properties";

export const REGION_TYPES: Record<string, string> = {
  PROVINCE: "استان",
  COUNTY: "شهرستان",
  DISTRICT: "بخش",
  DEHESTAN: "دهستان",
  CITY: "شهر",
  ROAD: "محور / جاده",
  VILLAGE: "روستا",
  AREA: "محدوده / محله / ناحیه شهری",
};

export const REGION_GEO_STATUS: Record<string, string> = {
  VERIFIED: "تأییدشده",
  UNVERIFIED: "نیازمند بررسی",
};

type RegionRow = {
  id: string; name: string; nameEn: string; altNames: string; type: string;
  parentId: string | null; provinceId: string | null;
  lat: number | null; lng: number | null; geoStatus: string;
  isActive: boolean; isFeatured: boolean; sort: number; description: string;
  legacyCityId: string | null; legacyAreaId: string | null;
  _count?: { properties: number };
};

export type RegionNode = Omit<RegionRow, "_count"> & {
  typeLabel: string;
  count: number; // REAL count of published listings directly attached
  totalCount: number; // direct + descendants
  children: RegionNode[];
  path: string; // "شهرستان مشهد › دهستان میان ولایت › رضویه"
};

type NationalRegionData = {
  provinces: { id: number; name: string; slug: string; lat: number | null; lng: number | null }[];
  counties: { id: number; name: string; slug: string; provinceId: number; lat: number | null; lng: number | null }[];
  districts: { id: number; name: string; slug: string; provinceId: number; countyId: number }[];
  cities: { id: number; name: string; slug: string; provinceId: number; countyId: number; districtId: number }[];
  urbanZones: { id: number; name: string; slug: string; provinceId: number; countyId: number; districtId: number; cityId: number }[];
  ruralDistricts: { id: number; name: string; slug: string; provinceId: number; countyId: number; districtId: number }[];
};

const NATIONAL_REGIONS = iranAdministrativeDivisions as NationalRegionData;
let nationalRegionsBootstrap: Promise<void> | null = null;

function normalizeAdministrativeName(value: string): string {
  return value
    .replace(/^استان\s*/, "")
    .replace(/^شهرستان\s*/, "")
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa");
}

function existingKey(type: string, parentId: string | null, name: string): string {
  return type + ":" + (parentId ?? "") + ":" + normalizeAdministrativeName(name);
}

async function createRegionChunks(rows: Record<string, unknown>[]): Promise<void> {
  const size = 40;
  for (let index = 0; index < rows.length; index += size) {
    await db.region.createMany({ data: rows.slice(index, index + size) as never[] });
  }
}

/**
 * Idempotently seed the complete national administrative hierarchy:
 * province → county → district → city → urban zone, plus rural districts.
 * Existing curated VillaSento nodes (especially Mashhad and the Santoo route)
 * are reused and never overwritten. Only coordinates available from the
 * dataset's attributed GeoNames province/county centre file are applied.
 */
async function ensureNationalAdministrativeRegions(): Promise<void> {
  if (!nationalRegionsBootstrap) {
    nationalRegionsBootstrap = (async () => {
      const existing = await db.region.findMany({
        select: { id: true, name: true, nameEn: true, type: true, parentId: true, provinceId: true },
      });

      const byTypeParentName = new Map<string, string>();
      const byTypeProvinceName = new Map<string, string>();
      for (const row of existing) {
        byTypeParentName.set(existingKey(row.type, row.parentId, row.name), row.id);
        if (row.provinceId) {
          byTypeProvinceName.set(existingKey(row.type, row.provinceId, row.name), row.id);
        }
      }

      const findExisting = (type: string, parentId: string | null, provinceId: string, name: string) =>
        byTypeParentName.get(existingKey(type, parentId, name)) ??
        byTypeProvinceName.get(existingKey(type, provinceId, name)) ??
        null;

      const provinceIds = new Map<number, string>();
      const provinceRows: Record<string, unknown>[] = [];
      NATIONAL_REGIONS.provinces.forEach((province, index) => {
        const key = normalizeAdministrativeName(province.name);
        const existingId = existing.find((row) =>
          row.type === "PROVINCE" && normalizeAdministrativeName(row.name) === key
        )?.id;
        const id = existingId ?? "iran-province-" + province.id;
        provinceIds.set(province.id, id);
        if (existingId) return;
        provinceRows.push({
          id,
          name: province.name,
          nameEn: "iran-province-" + province.id,
          altNames: province.slug,
          type: "PROVINCE",
          parentId: null,
          provinceId: null,
          lat: province.lat,
          lng: province.lng,
          geoStatus: province.lat != null && province.lng != null ? "VERIFIED" : "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: province.name === "خراسان رضوی" ? 0 : 100 + index,
          description: "تقسیمات کشوری سال ۱۴۰۴؛ مختصات مرکز استان از GeoNames (با ذکر منبع).",
        });
      });
      await createRegionChunks(provinceRows);

      const countyIds = new Map<number, string>();
      const countyRows: Record<string, unknown>[] = [];
      NATIONAL_REGIONS.counties.forEach((county, index) => {
        const provinceId = provinceIds.get(county.provinceId);
        if (!provinceId) return;
        const existingId = findExisting("COUNTY", provinceId, provinceId, county.name);
        const id = existingId ?? "iran-county-" + county.id;
        countyIds.set(county.id, id);
        if (existingId) return;
        countyRows.push({
          id,
          name: county.name,
          nameEn: "iran-county-" + county.id,
          altNames: county.slug,
          type: "COUNTY",
          parentId: provinceId,
          provinceId,
          lat: county.lat,
          lng: county.lng,
          geoStatus: county.lat != null && county.lng != null ? "VERIFIED" : "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: index + 1,
          description: "تقسیمات کشوری سال ۱۴۰۴؛ مختصات مرکز شهرستان/کرسی اداری از GeoNames و نه مرز شهرستان.",
        });
      });
      await createRegionChunks(countyRows);

      const districtIds = new Map<number, string>();
      const districtRows: Record<string, unknown>[] = [];
      NATIONAL_REGIONS.districts.forEach((district, index) => {
        const parentId = countyIds.get(district.countyId);
        const provinceId = provinceIds.get(district.provinceId);
        if (!parentId || !provinceId) return;
        const existingId = findExisting("DISTRICT", parentId, provinceId, district.name);
        const id = existingId ?? "iran-district-" + district.id;
        districtIds.set(district.id, id);
        if (existingId) return;
        districtRows.push({
          id,
          name: district.name,
          nameEn: "iran-district-" + district.id,
          altNames: district.slug,
          type: "DISTRICT",
          parentId,
          provinceId,
          lat: null,
          lng: null,
          geoStatus: "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: index + 1,
          description: "بخش بر اساس فایل رسمی تقسیمات کشوری سال ۱۴۰۴؛ برای تعیین نقطه ملک از نقشه نشان استفاده کنید.",
        });
      });
      await createRegionChunks(districtRows);

      const cityIds = new Map<number, string>();
      const cityRows: Record<string, unknown>[] = [];
      NATIONAL_REGIONS.cities.forEach((city, index) => {
        const districtId = districtIds.get(city.districtId);
        const countyId = countyIds.get(city.countyId);
        const provinceId = provinceIds.get(city.provinceId);
        if (!districtId || !countyId || !provinceId) return;
        // Reuse historic city nodes which were directly attached to a county
        // (e.g. Mashhad) as well as a node under its exact district.
        const existingId =
          findExisting("CITY", districtId, provinceId, city.name) ??
          findExisting("CITY", countyId, provinceId, city.name);
        const id = existingId ?? "iran-city-" + city.id;
        cityIds.set(city.id, id);
        if (existingId) return;
        cityRows.push({
          id,
          name: city.name,
          nameEn: "iran-city-" + city.id,
          altNames: city.slug,
          type: "CITY",
          parentId: districtId,
          provinceId,
          lat: null,
          lng: null,
          geoStatus: "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: index + 1,
          description: "شهر بر اساس فایل تقسیمات کشوری سال ۱۴۰۴؛ مختصات دقیق نقطه ملک باید روی نقشه نشان انتخاب شود.",
        });
      });
      await createRegionChunks(cityRows);

      const urbanRows: Record<string, unknown>[] = [];
      NATIONAL_REGIONS.urbanZones.forEach((zone, index) => {
        const cityId = cityIds.get(zone.cityId);
        const provinceId = provinceIds.get(zone.provinceId);
        if (!cityId || !provinceId) return;
        if (findExisting("AREA", cityId, provinceId, zone.name)) return;
        urbanRows.push({
          id: "iran-urban-zone-" + zone.id,
          name: zone.name,
          nameEn: "iran-urban-zone-" + zone.id,
          altNames: zone.slug,
          type: "AREA",
          parentId: cityId,
          provinceId,
          lat: null,
          lng: null,
          geoStatus: "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: index + 1,
          description: "ناحیه شهری بر اساس داده تقسیمات کشوری؛ برای نقطه دقیق ملک از نقشه نشان استفاده کنید.",
        });
      });
      await createRegionChunks(urbanRows);

      const ruralRows: Record<string, unknown>[] = [];
      NATIONAL_REGIONS.ruralDistricts.forEach((rural, index) => {
        const districtId = districtIds.get(rural.districtId);
        const provinceId = provinceIds.get(rural.provinceId);
        if (!districtId || !provinceId) return;
        const existingId = findExisting("DEHESTAN", districtId, provinceId, rural.name);
        if (existingId) return;
        ruralRows.push({
          id: "iran-rural-district-" + rural.id,
          name: rural.name,
          nameEn: "iran-rural-district-" + rural.id,
          altNames: rural.slug,
          type: "DEHESTAN",
          parentId: districtId,
          provinceId,
          lat: null,
          lng: null,
          geoStatus: "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: index + 1,
          description: "دهستان بر اساس فایل تقسیمات کشوری سال ۱۴۰۴؛ برای ثبت موقعیت دقیق ملک از نقشه نشان استفاده کنید.",
        });
      });
      await createRegionChunks(ruralRows);

      // Make the Mashhad locality "Shahnameh" available to both creation forms
      // without requiring a manual production seed command. The locality is
      // attached to the real Mashhad City node; no unverified coordinates are
      // guessed or written.
      const mashhadProvince = NATIONAL_REGIONS.provinces.find(
        (province) => normalizeAdministrativeName(province.name) === "خراسان رضوی",
      );
      const mashhadProvinceRegionId = mashhadProvince ? provinceIds.get(mashhadProvince.id) : undefined;
      const mashhadCityRegion = mashhadProvinceRegionId
        ? await db.region.findFirst({
            where: { name: "مشهد", type: "CITY", provinceId: mashhadProvinceRegionId, isActive: true },
            select: { id: true, provinceId: true, legacyCityId: true },
          })
        : null;
      if (mashhadCityRegion?.provinceId) {
        // Preserve the old City foreign key where the legacy lookup table has
        // a matching Mashhad record. New Region-only installations still work
        // through the direct parent link when no legacy City exists.
        const mashhadLegacyProvince = await db.province.findFirst({
          where: { name: "خراسان رضوی" },
          select: { id: true },
        });
        const legacyMashhadCity = mashhadLegacyProvince
          ? await db.city.findFirst({
              where: { name: "مشهد", provinceId: mashhadLegacyProvince.id },
              select: { id: true },
            })
          : null;
        const mashhadLegacyCityId = mashhadCityRegion.legacyCityId ?? legacyMashhadCity?.id ?? null;
        if (mashhadLegacyCityId && mashhadCityRegion.legacyCityId !== mashhadLegacyCityId) {
          await db.region.update({
            where: { id: mashhadCityRegion.id },
            data: { legacyCityId: mashhadLegacyCityId },
          });
        }

        const shahnamehData = {
          name: "شاهنامه",
          type: "AREA",
          altNames: "بلوار شاهنامه|شاهنامه مشهد",
          parentId: mashhadCityRegion.id,
          provinceId: mashhadCityRegion.provinceId,
          lat: null,
          lng: null,
          geoStatus: "UNVERIFIED",
          isActive: true,
          isFeatured: false,
          sort: 50,
          description: "محدوده/بلوار شاهنامه در محله فردوسی شهر مشهد. نام و انتساب شهری بر اساس نشانی‌های منتشرشده؛ مختصات دقیق ملک باید جداگانه از روی نقشه تعیین شود.",
          legacyCityId: mashhadLegacyCityId,
        };
        await db.region.upsert({
          where: { nameEn: "shahnameh" },
          update: shahnamehData,
          create: { ...shahnamehData, nameEn: "shahnameh" },
        });
      }

      console.info("[regions] national administrative hierarchy ready", {
        provinces: NATIONAL_REGIONS.provinces.length,
        counties: NATIONAL_REGIONS.counties.length,
        districts: NATIONAL_REGIONS.districts.length,
        cities: NATIONAL_REGIONS.cities.length,
        urbanZones: NATIONAL_REGIONS.urbanZones.length,
        ruralDistricts: NATIONAL_REGIONS.ruralDistricts.length,
      });
    })();
  }

  try {
    await nationalRegionsBootstrap;
  } catch (error) {
    // A transient database/race failure must not make region browsing unavailable.
    nationalRegionsBootstrap = null;
    console.warn("[regions] national administrative directory bootstrap skipped:", error);
  }
}

/** All regions (optionally including inactive records for the admin panel). */
async function fetchRegions(opts?: { includeInactive?: boolean }): Promise<RegionRow[]> {
  await ensureNationalAdministrativeRegions();
  return db.region.findMany({
    where: opts?.includeInactive ? {} : { isActive: true },
    orderBy: [{ sort: "asc" }, { name: "asc" }],
    include: { _count: { select: { properties: { where: { status: "PUBLISHED" } } } } },
  }) as unknown as Promise<RegionRow[]>;
}

/** Lightweight rows for autocomplete: counts are only needed by the public full tree. */
async function fetchRegionsForSearch(): Promise<RegionRow[]> {
  await ensureNationalAdministrativeRegions();
  return db.region.findMany({
    where: { isActive: true },
    orderBy: [{ sort: "asc" }, { name: "asc" }],
  }) as unknown as Promise<RegionRow[]>;
}

function buildPath(byId: Map<string, RegionRow>, node: RegionRow): string {
  const parts: string[] = [node.name];
  let cur = node.parentId;
  while (cur) {
    const parent = byId.get(cur);
    if (!parent) break;
    parts.unshift(parent.name);
    cur = parent.parentId;
  }
  return parts.join(" › ");
}

function buildTree(rows: RegionRow[]): RegionNode[] {
  const countByDirect = new Map<string, number>();
  const rowById = new Map(rows.map((row) => [row.id, row]));
  for (const r of rows) countByDirect.set(r.id, r._count?.properties ?? 0);

  const nodes = new Map<string, RegionNode>();
  for (const r of rows) {
    nodes.set(r.id, {
      ...r,
      _count: undefined,
      typeLabel: REGION_TYPES[r.type] ?? r.type,
      count: countByDirect.get(r.id) ?? 0,
      totalCount: 0,
      children: [],
      path: buildPath(rowById, r),
    } as RegionNode);
  }
  const roots: RegionNode[] = [];
  for (const node of nodes.values()) {
    if (node.parentId && nodes.has(node.parentId)) nodes.get(node.parentId)!.children.push(node);
    else roots.push(node);
  }
  // aggregate real counts up the tree
  const aggregate = (node: RegionNode): number => {
    node.totalCount = node.count + node.children.reduce((sum, c) => sum + aggregate(c), 0);
    return node.totalCount;
  };
  roots.forEach(aggregate);
  return roots;
}

/** Public: full active tree + real counts + verified bbox of the target corridor */
export async function regionTreePublic() {
  const rows = await fetchRegions();
  const tree = buildTree(rows);
  // map focus = the FEATURED (main) verified regions first — the جاده سنتو
  // corridor itself — falling back to every verified region with coordinates.
  const featured = rows.filter((r) => r.isFeatured && r.geoStatus === "VERIFIED" && r.lat != null && r.lng != null);
  const santooFocus = rows.filter((r) =>
    ["santoo-road", "razaviyeh", "nazariyeh", "chahar-fasl"].includes(r.nameEn) &&
    r.geoStatus === "VERIFIED" && r.lat != null && r.lng != null
  );
  // National province/county centres must not zoom the default map out to all Iran.
  const scope = featured.length ? featured : santooFocus;
  const bbox = scope.length
    ? {
        minLat: Math.min(...scope.map((r) => r.lat!)),
        maxLat: Math.max(...scope.map((r) => r.lat!)),
        minLng: Math.min(...scope.map((r) => r.lng!)),
        maxLng: Math.max(...scope.map((r) => r.lng!)),
      }
    : null;
  return { tree, bbox, total: rows.length };
}

/** Public: featured (main) regions for the home page — real counts only */
export async function featuredRegions(limit = 12) {
  const rows = await fetchRegions();
  const tree = buildTree(rows);
  const flat: RegionNode[] = [];
  const walk = (nodes: RegionNode[]) => nodes.forEach((n) => { flat.push(n); walk(n.children); });
  walk(tree);
  return flat
    .filter((r) => r.isFeatured)
    .sort((a, b) => b.totalCount - a.totalCount || a.sort - b.sort)
    .slice(0, limit);
}

export type RegionSearchFilters = {
  provinceId?: string;
  /** Region id or legacy City id. Descendants inherit the matching city scope. */
  cityId?: string;
  parentId?: string;
  type?: string[];
  /** Excludes structural parent levels while allowing future locality types. */
  excludeType?: string[];
};

/** Public: search by Persian/Latin/alternative names and real hierarchy filters. */
export async function searchRegions(q: string, limit = 50, filters: RegionSearchFilters = {}) {
  const term = q.trim();
  const rows = await fetchRegionsForSearch();
  const tree = buildTree(rows);
  const flat: RegionNode[] = [];
  const walk = (nodes: RegionNode[]) => nodes.forEach((n) => { flat.push(n); walk(n.children); });
  walk(tree);
  const byId = new Map(flat.map((node) => [node.id, node]));
  const norm = (s: string) => s.replace(/\u200c/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const needle = norm(term);

  const hasAncestor = (node: RegionNode, predicate: (ancestor: RegionNode) => boolean) => {
    let current: RegionNode | undefined = node;
    for (let depth = 0; current && depth < 12; depth++) {
      if (predicate(current)) return true;
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return false;
  };

  return flat
    .filter((r) => {
      if (filters.provinceId && !hasAncestor(r, (ancestor) =>
        ancestor.id === filters.provinceId || r.provinceId === filters.provinceId
      )) return false;
      // A city scope may be supplied by the modern Region city node, the
      // legacy City id, or both. Treat those two identifiers as alternative
      // links: older curated corridors can be siblings of the City node while
      // still carrying its explicit legacyCityId relation.
      if (filters.parentId || filters.cityId) {
        const matchesParent = filters.parentId
          ? hasAncestor(r, (ancestor) => ancestor.id === filters.parentId)
          : false;
        const matchesLegacyCity = filters.cityId
          ? hasAncestor(r, (ancestor) => ancestor.id === filters.cityId || ancestor.legacyCityId === filters.cityId)
          : false;
        if (!matchesParent && !matchesLegacyCity) return false;
      }
      if (filters.type?.length && !filters.type.includes(r.type)) return false;
      if (filters.excludeType?.includes(r.type)) return false;
      if (!needle) return true;
      if (norm(r.name).includes(needle)) return true;
      if (r.nameEn.toLowerCase().includes(needle)) return true;
      const alts = r.altNames.split("|").map((a) => norm(a)).filter(Boolean);
      return alts.some((a) => a.includes(needle) || needle.includes(a));
    })
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "fa"))
    .slice(0, Math.max(1, Math.min(300, limit)))
    // Search consumers need the node metadata, not a nested copy of its entire subtree.
    // Keep parent paths and legacy links while avoiding large, repetitive API payloads.
    .map((region) => ({ ...region, children: [] }));
}

/** Region by Latin slug (active) with parent chain + real counts */
export async function regionBySlug(slug: string) {
  const row = await db.region.findUnique({ where: { nameEn: slug }, include: { _count: { select: { properties: { where: { status: "PUBLISHED" } } } } } });
  if (!row || !row.isActive) return null;
  const chain: { name: string; nameEn: string }[] = [];
  let cur = row.parentId;
  for (let i = 0; cur && i < 10; i++) {
    const parent = await db.region.findUnique({ where: { id: cur }, select: { name: true, nameEn: true, parentId: true, isActive: true } });
    if (!parent) break;
    chain.unshift({ name: parent.name, nameEn: parent.nameEn });
    cur = parent.parentId;
  }
  const children = await db.region.findMany({
    where: { parentId: row.id, isActive: true },
    orderBy: [{ sort: "asc" }, { name: "asc" }],
    select: { id: true, name: true, nameEn: true, type: true, lat: true, lng: true, geoStatus: true, _count: { select: { properties: { where: { status: "PUBLISHED" } } } } },
  });
  // nearby verified regions = siblings (+parent road/dehestan) with real coordinates
  const siblingIds = (await db.region.findMany({ where: { parentId: row.parentId ?? undefined, isActive: true }, select: { id: true } })).map((s) => s.id);
  const nearby = await db.region.findMany({
    where: { id: { in: siblingIds, not: row.id }, isActive: true, geoStatus: "VERIFIED", lat: { not: null } },
    orderBy: { sort: "asc" },
    take: 8,
    select: { id: true, name: true, nameEn: true, type: true, lat: true, lng: true },
  });
  return {
    ...row,
    typeLabel: REGION_TYPES[row.type] ?? row.type,
    count: row._count.properties,
    ancestors: chain,
    children,
    nearby,
  };
}

/** Resolve a region + all its descendants (self included) — used by search filters */
export async function regionWithDescendantsIds(idOrSlug: string): Promise<string[]> {
  const region = await db.region.findFirst({
    where: { OR: [{ id: idOrSlug }, { nameEn: idOrSlug }] },
    select: { id: true, isActive: true },
  });
  if (!region || !region.isActive) return [];
  const ids: string[] = [region.id];
  let frontier = [region.id];
  for (let depth = 0; depth < 8 && frontier.length; depth++) {
    const kids = await db.region.findMany({ where: { parentId: { in: frontier }, isActive: true }, select: { id: true } });
    frontier = kids.map((k) => k.id);
    ids.push(...frontier);
  }
  return ids;
}

// ───────────────────────── Admin CRUD ─────────────────────────

function assertAdmin(user: SafeUser) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
}

export async function adminListRegions(user: SafeUser, q?: string) {
  assertAdmin(user);
  await ensureNationalAdministrativeRegions();

  // Avoid Prisma's per-region relation-count expansion over the 6,157-node
  // national hierarchy. One grouped aggregate is lighter while preserving the
  // direct + descendant listing counts shown in the admin UI.
  const [rows, propertyCounts] = await Promise.all([
    db.region.findMany({
      orderBy: [{ sort: "asc" }, { name: "asc" }],
    }),
    db.property.groupBy({
      by: ["regionId"],
      where: { status: "PUBLISHED", regionId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const countsByRegion = new Map<string, number>();
  for (const item of propertyCounts) {
    if (item.regionId) countsByRegion.set(item.regionId, item._count._all);
  }
  const rowsWithCounts = rows.map((row) => ({
    ...row,
    _count: { properties: countsByRegion.get(row.id) ?? 0 },
  })) as unknown as RegionRow[];

  const tree = buildTree(rowsWithCounts);
  if (!q?.trim()) return { tree, types: REGION_TYPES };
  const needle = q.trim().toLowerCase();
  const flat: RegionNode[] = [];
  const walk = (nodes: RegionNode[]) => nodes.forEach((n) => { flat.push(n); walk(n.children); });
  walk(tree);
  return {
    tree: flat.filter((r) =>
      r.name.toLowerCase().includes(needle) ||
      r.nameEn.toLowerCase().includes(needle) ||
      r.altNames.toLowerCase().includes(needle)
    ),
    types: REGION_TYPES,
  };
}

export type RegionUpsertInput = {
  id?: string;
  name?: string;
  nameEn?: string;
  altNames?: string;
  type?: string;
  parentId?: string | null;
  /** numbers or numeric strings (the admin form sends strings) */
  lat?: number | string | null;
  lng?: number | string | null;
  geoStatus?: string;
  isActive?: boolean;
  isFeatured?: boolean;
  sort?: number | string;
  description?: string;
};

export async function upsertRegion(user: SafeUser, input: RegionUpsertInput) {
  assertAdmin(user);
  const name = input.name?.trim();
  if (!name) throw badRequest("نام منطقه الزامی است");
  if (name.length > 80) throw badRequest("نام منطقه طولانی است");

  // coerce numeric-ish inputs (admin form sends strings) — server-side validation
  const toNum = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = typeof v === "number" ? v : Number(String(v).trim());
    if (!Number.isFinite(n)) throw badRequest("مختصات جغرافیایی باید عدد معتبر باشد");
    return n;
  };
  const lat = toNum(input.lat);
  const lng = toNum(input.lng);
  const sort = Math.max(0, Math.trunc(toNum(input.sort) ?? 0));

  if (!input.id) {
    if (!input.nameEn?.trim()) throw badRequest("شناسه لاتین (nameEn) الزامی است");
    if (!/^[a-z0-9-]{2,80}$/.test(input.nameEn.trim())) throw badRequest("شناسه لاتین باید فقط شامل حروف انگلیسی کوچک، رقم و خط تیره باشد");
  }
  if (input.type && !(input.type in REGION_TYPES)) throw badRequest("نوع منطقه نامعتبر است");
  if (input.geoStatus && !(input.geoStatus in REGION_GEO_STATUS)) throw badRequest("وضعیت تأیید موقعیت نامعتبر است");
  if ((lat != null) !== (lng != null)) throw badRequest("طول و عرض جغرافیایی باید با هم ثبت شوند");
  if (lat != null && (lat < -90 || lat > 90 || lng! < -180 || lng! > 180)) throw badRequest("مختصات خارج از محدوده جهانی است");

  const dup = await db.region.findFirst({
    where: {
      name,
      ...(input.id ? { id: { not: input.id } } : {}),
    },
    select: { id: true, name: true, parent: { select: { name: true } } },
  });
  if (dup) throw badRequest(`منطقه‌ای با نام «${name}»${dup.parent ? ` زیرمجموعه «${dup.parent.name}»` : ""} از قبل ثبت شده است`);

  if (input.parentId) {
    const parent = await db.region.findUnique({ where: { id: input.parentId } });
    if (!parent) throw badRequest("منطقه مادر نامعتبر است");
    if (input.id && input.parentId === input.id) throw badRequest("منطقه مادر نمی‌تواند خود منطقه باشد");
    // prevent cycles: parent must not be a descendant of the region
    if (input.id) {
      const descIds = await regionWithDescendantsIds(input.id);
      if (descIds.includes(input.parentId)) throw badRequest("منطقه مادر نمی‌تواند زیرمجموعه خود منطقه باشد");
    }
  }

  const payload = {
    name,
    altNames: input.altNames?.trim() ?? "",
    type: input.type && input.type in REGION_TYPES ? input.type : "AREA",
    parentId: input.parentId ?? null,
    lat,
    lng,
    geoStatus: input.geoStatus === "VERIFIED" ? "VERIFIED" : "UNVERIFIED",
    isActive: input.isActive ?? true,
    isFeatured: input.isFeatured ?? false,
    sort,
    description: input.description?.trim() ?? "",
  };

  let region;
  if (input.id) {
    region = await db.region.update({ where: { id: input.id }, data: payload });
  } else {
    // unique nameEn with numeric suffix on conflict
    let nameEn = input.nameEn!.trim();
    for (let i = 2; i < 30; i++) {
      const clash = await db.region.findUnique({ where: { nameEn }, select: { id: true } });
      if (!clash) break;
      nameEn = `${input.nameEn!.trim()}-${i}`;
    }
    region = await db.region.create({ data: { ...payload, nameEn } });
  }

  // keep denormalized provinceId consistent
  const root = await (async () => {
    let cur = region.parentId;
    for (let i = 0; cur && i < 10; i++) {
      const parent = await db.region.findUnique({ where: { id: cur }, select: { id: true, type: true, parentId: true } });
      if (!parent) break;
      if (parent.type === "PROVINCE") return parent.id;
      cur = parent.parentId;
    }
    return null;
  })();
  if (root !== region.provinceId) {
    await db.region.update({ where: { id: region.id }, data: { provinceId: root } });
  }

  await audit({
    actorId: user.id,
    action: input.id ? "REGION_UPDATE" : "REGION_CREATE",
    entity: "Region",
    entityId: region.id,
    meta: { name: region.name, nameEn: region.nameEn },
  });
  return region;
}

export async function toggleRegionActive(user: SafeUser, id: string) {
  assertAdmin(user);
  const region = await db.region.findUnique({ where: { id } });
  if (!region) throw notFound("منطقه یافت نشد");
  const updated = await db.region.update({ where: { id }, data: { isActive: !region.isActive } });
  await audit({ actorId: user.id, action: "REGION_TOGGLE", entity: "Region", entityId: id, meta: { isActive: updated.isActive } });
  return updated;
}

export async function deleteRegion(user: SafeUser, id: string) {
  assertAdmin(user);
  const region = await db.region.findUnique({ where: { id }, include: { _count: { select: { children: true, properties: true } } } });
  if (!region) throw notFound("منطقه یافت نشد");
  if (region._count.children > 0) throw badRequest("ابتدا زیرمجموعه‌های این منطقه را حذف یا جابه‌جا کنید");
  if (region._count.properties > 0) throw badRequest("به این منطقه آگهی متصل است؛ می‌توانید آن را غیرفعال کنید");
  await db.region.delete({ where: { id } });
  await audit({ actorId: user.id, action: "REGION_DELETE", entity: "Region", entityId: id, meta: { name: region.name } });
  return { ok: true };
}
