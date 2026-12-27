/**
 * VillaSento Admin Lead Crawler — پنل مدیریت (دیوار + شیپور)
 * ----------------------------------------------------------
 * Same engine as the CLI tool at `scripts/lead-crawler/` (single source of
 * truth: the lib/*.mjs modules are imported directly), exposed to the admin
 * panel through a file-based run registry — no DB schema change.
 *
 * Compliance posture (kept identical to the CLI):
 *  - Only publicly-served data is collected; requests are rate-limited
 *    (min 400 ms between calls) and we stop politely on 403/429.
 *  - NO captcha / auth / anti-bot bypass exists anywhere: Divar phones are
 *    only fetched when the operator supplies their OWN logged-in session
 *    cookie; otherwise the row is stored without a phone (`login_required`).
 *  - The Divar cookie is kept in memory for the duration of one run and is
 *    never written to disk (manifest only records `divarCookieProvided`).
 *
 * Run layout on disk (per-day folder, ad-unique image names):
 *   $LEAD_CRAWLER_DATA_DIR (default <cwd>/data/lead-crawler)
 *     └── YYYY-MM-DD/            ← Asia/Tehran day folder
 *          └── run-<id>/
 *               ├── run.json     (manifest = registry entry + progress)
 *               ├── items-*.jsonl
 *               ├── leads-*.xlsx (15 Persian RTL columns)
 *               └── images/      ({divar|sheypoor}-{code}-{n}.<ext>)
 */
import { z } from "zod";
import { mkdir, writeFile, readFile, readdir, rename } from "node:fs/promises";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ApiError, badRequest } from "@/server/http";

// ── Crawler engine (shared with the CLI) ──
import {
  searchDivarPosts,
  fetchDivarPost,
  fetchDivarPhones,
  ensureDivarCities,
  pickDivarCities,
} from "../../../scripts/lead-crawler/lib/divar.mjs";
import { searchSheypoor, fetchSheypoorDetail } from "../../../scripts/lead-crawler/lib/sheypoor.mjs";
import { writeLeadsXlsx } from "../../../scripts/lead-crawler/lib/excel.mjs";
import { saveAdImages } from "../../../scripts/lead-crawler/lib/images.mjs";
import { sleep, tehranToday, tehranStamp, priceToNumber, sanitizeForFile } from "../../../scripts/lead-crawler/lib/util.mjs";
import { BlockedError } from "../../../scripts/lead-crawler/lib/http.mjs";

/** Test hook passthrough — lets offline suites seed the city cache. */
export { _setDivarCitiesForTests } from "../../../scripts/lead-crawler/lib/divar.mjs";

// ─────────────────────────────── types ───────────────────────────────

export type CrawlSource = "divar" | "sheypoor" | "both";

export type LeadRow = {
  source: "divar" | "sheypoor";
  code: string;
  title: string;
  city?: string;
  district?: string;
  location?: string;
  category?: string;
  categoryName?: string;
  postedAt?: string;
  priceText?: string | number;
  priceAmount?: number | null;
  description?: string;
  attributes?: { k: string; v: string }[];
  phones?: string[];
  phoneStatus?: string;
  phoneMasked?: string;
  link?: string;
  images?: string[];
  imageFiles?: string[];
};

export type RunProgress = {
  phase: string;
  collected: number;
  processed: number;
  total: number;
  imagesSaved: number;
};

export type CrawlRunManifest = {
  id: string;
  status: "running" | "done" | "stopped" | "failed" | "interrupted";
  requestedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  requestedBy: { id: string; phone: string; fullName: string | null };
  params: {
    source: CrawlSource;
    city: string;
    category: string;
    divarCityId: string | null;
    divarCityName: string | null;
    divarCategory: string;
    sheypoorCityPath: string;
    sheypoorCategory: string;
    maxItems: number;
    maxPages: number;
    delayMs: number;
    includeImages: boolean;
    divarCookieProvided: boolean; // the cookie itself is NEVER persisted
  };
  dayDir: string; // YYYY-MM-DD (Asia/Tehran)
  dir: string; // "<day>/<runId>" relative to DATA_ROOT
  excelFile: string | null;
  jsonlFile: string | null;
  progress: RunProgress;
  result: {
    leads: number;
    phonesOk: number;
    imagesSaved: number;
    stopped: boolean;
    blocked: { divar: boolean; sheypoor: boolean };
    perSource: { divar: number; sheypoor: number };
    errors: string[];
  } | null;
  error: string | null;
};

/** Injectable engine — lets the offline test suite run without any network. */
export type CrawlerDeps = {
  searchDivarPosts(opts: {
    cityIds: string[];
    category: string;
    lastPostDate?: string | null;
    timeoutMs?: number;
  }): Promise<{
    rows: { token: string; title: string; priceText?: string; district?: string; cityPersian?: string }[];
    lastPostDate: string | null;
    hasNextPage: boolean;
  }>;
  fetchDivarPost(
    token: string,
    opts?: { timeoutMs?: number }
  ): Promise<{
    status: string;
    error?: string;
    code?: string;
    title?: string;
    city?: string;
    district?: string;
    category?: string;
    postedAt?: string;
    priceText?: string;
    priceAmount?: number | null;
    description?: string;
    attributes?: { k: string; v: string }[];
    images?: string[];
    contactUuid?: string | null;
    hideContact?: boolean;
    link?: string;
  }>;
  fetchDivarPhones(
    token: string,
    contactUuid: string,
    cookie: string,
    opts?: { timeoutMs?: number }
  ): Promise<{ phones: string[]; reason: string }>;
  searchSheypoor(opts: {
    cityPath: string;
    category: string;
    page?: number;
    timeoutMs?: number;
  }): Promise<{ rows: LeadRow[]; url?: string; notFound?: boolean }>;
  fetchSheypoorDetail(
    adUrl: string,
    opts?: { timeoutMs?: number }
  ): Promise<{ status: string; row?: LeadRow | null; phones?: string[]; images?: string[]; error?: string }>;
  saveAdImages(opts: {
    urls: string[];
    source: string;
    code: string;
    dayDir: string;
    delayMs?: number;
    maxPerAd?: number;
    fetcher?: unknown;
  }): Promise<string[]>;
  writeLeadsXlsx(filePath: string, rows: LeadRow[], meta?: Record<string, unknown>): Promise<string>;
  sleep(ms: number): Promise<void>;
  tehranToday(): string;
  tehranStamp(): string;
};

const realDeps: CrawlerDeps = {
  searchDivarPosts,
  fetchDivarPost,
  fetchDivarPhones,
  searchSheypoor,
  fetchSheypoorDetail,
  saveAdImages,
  writeLeadsXlsx,
  sleep,
  tehranToday,
  tehranStamp,
} as unknown as CrawlerDeps;

// ────────────────────────────── constants ──────────────────────────────

const DATA_ROOT = process.env.LEAD_CRAWLER_DATA_DIR || path.join(process.cwd(), "data", "lead-crawler");
// Stamp is HHMM (4 digits) as produced by tehranStamp(); older runs/tests used
// HHMMSS (6). Accept both — a stricter regex made stop/detail/download/image
// lookups 404 for every real run id like run-20261227-1154-6243c6.
const RUN_ID_RE = /^run-[0-9]{8}-[0-9]{4,6}-[a-z0-9]{4,10}$/i;
const DAY_DIR_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const ARTIFACT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,140}$/;
const STALE_RUNNING_MS = 15 * 60 * 1000;
const MAX_MANIFEST_ERRORS = 30;

export const DEFAULTS = { maxItems: 40, maxPages: 8, delayMs: 1200, includeImages: true } as const;
export const LIMITS = { maxItems: 120, maxPages: 15, minDelayMs: 400, maxDelayMs: 10_000 } as const;

export const KNOWN_CATEGORIES = [
  "real-estate",
  "villa",
  "apartment-sell",
  "apartment-rent",
  "land",
  "commercial-sell",
  "commercial-rent",
  "industry-agriculture-business-sell",
] as const;

export const CATEGORY_LABELS: Record<string, string> = {
  "real-estate": "همه املاک",
  villa: "ویلا",
  "apartment-sell": "فروش آپارتمان",
  "apartment-rent": "اجاره آپارتمان",
  land: "زمین و کلنگی",
  "commercial-sell": "فروش تجاری/اداری",
  "commercial-rent": "اجاره تجاری/اداری",
  "industry-agriculture-business-sell": "صنعتی/کشاورزی/تجاری",
};

export const SHEYPOOR_CATEGORY_ALIASES: Record<string, string> = {
  villa: "villa-for-sale",
  "apartment-sell": "houses-apartments-for-sale",
  "apartment-rent": "house-apartment-for-rent",
  "real-estate": "real-estate",
};

const PHASE_FA: Record<string, string> = {
  init: "آماده‌سازی",
  "divar.search": "جستجوی فهرست دیوار",
  "divar.details": "خواندن جزئیات آگهی‌های دیوار",
  "sheypoor.search": "جستجوی فهرست شیپور",
  "sheypoor.details": "خواندن جزئیات آگهی‌های شیپور",
  "stopping": "در حال توقف",
  excel: "ساخت فایل اکسل",
  done: "پایان",
};

export const STATUS_FA: Record<string, string> = {
  running: "در حال اجرا",
  done: "تکمیل شد",
  stopped: "متوقف‌شده (دستی)",
  failed: "ناموفق",
  interrupted: "ناتمام (قطع‌شده)",
};

// ───────────────────────────── validation ─────────────────────────────

export const runInputSchema = z.object({
  source: z.enum(["divar", "sheypoor", "both"]),
  city: z.string().trim().min(2).max(80),
  category: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9][a-z0-9-]{1,59}$/i, "دسته باید اسلاگ انگلیسی باشد (مثل villa یا apartment-sell)"),
  maxItems: z.number().int().min(1).max(LIMITS.maxItems).optional(),
  maxPages: z.number().int().min(1).max(LIMITS.maxPages).optional(),
  delayMs: z.number().int().min(LIMITS.minDelayMs).max(LIMITS.maxDelayMs).optional(),
  includeImages: z.boolean().optional(),
  divarCookie: z.string().max(4_000).optional(),
});

export type RunInputParsed = {
  source: CrawlSource;
  city: string;
  category: string;
  maxItems: number;
  maxPages: number;
  delayMs: number;
  includeImages: boolean;
  divarCookie: string;
};

/** Fill defaults + normalize input; throws ZodError → 400 with Persian text. */
export function normalizeRunInput(raw: unknown): RunInputParsed {
  const parsed = runInputSchema.parse(raw);
  return {
    source: parsed.source,
    city: parsed.city,
    category: parsed.category.toLowerCase(),
    maxItems: parsed.maxItems ?? DEFAULTS.maxItems,
    maxPages: parsed.maxPages ?? DEFAULTS.maxPages,
    delayMs: parsed.delayMs ?? DEFAULTS.delayMs,
    includeImages: parsed.includeImages ?? DEFAULTS.includeImages,
    divarCookie: (parsed.divarCookie ?? "").trim(),
  };
}

// ─────────────────────────── divar cities ───────────────────────────

type DivarCity = { id: number | string; name: string; slug: string; parent?: number | string };

/**
 * City search — backed by the shared loader in lib/divar.mjs (public
 * /v2/places/cities endpoint, in-memory + temp-file cached; offline tests
 * seed it via the _setDivarCitiesForTests hook).
 */
export async function searchDivarCities(query: string, limit = 8): Promise<DivarCity[]> {
  const { cities } = await ensureDivarCities();
  return pickDivarCities(cities, query, limit);
}

export async function findDivarCityExact(query: string): Promise<DivarCity | null> {
  const raw = String(query || "").trim();
  const q = raw.toLowerCase();
  const hits = await searchDivarCities(raw, 1);
  const exact = hits.find(
    (c) => String(c.slug).toLowerCase() === q || String(c.id) === q || c.name === raw
  );
  return exact ?? null;
}

// ─────────────────────────── run registry ───────────────────────────

/** In-process live runs: runId → cancel flag. */
const active = new Map<string, { cancel: boolean }>();
let activeRunId: string | null = null;

function runAbsDir(dir: string): string {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}\/run-[A-Za-z0-9-]+$/.test(dir)) {
    throw new ApiError(400, "شناسه اجرا نامعتبر است");
  }
  return path.join(DATA_ROOT, dir);
}

/** Resolve a file inside a run directory; blocks traversal of any kind. */
function safeRunFilePath(dir: string, fileName: string, subdir = ""): string {
  if (!ARTIFACT_NAME_RE.test(fileName) || fileName.includes("..")) {
    throw new ApiError(400, "نام فایل نامعتبر است");
  }
  const root = runAbsDir(dir);
  const abs = subdir ? path.join(root, subdir, fileName) : path.join(root, fileName);
  if (!abs.startsWith(root + path.sep)) throw new ApiError(400, "مسیر فایل نامعتبر است");
  return abs;
}

function newRunId(today: string, stamp: string): string {
  return `run-${today.replaceAll("-", "")}-${stamp}-${randomBytes(3).toString("hex")}`;
}

async function writeManifest(m: CrawlRunManifest): Promise<void> {
  const abs = path.join(runAbsDir(m.dir), "run.json");
  // Atomic write with a UNIQUE tmp name per writer: the executor updates
  // progress in the background while API readers/stopRun may also write the
  // manifest — a shared tmp name would make the second rename ENOENT.
  const tmp = `${abs}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(m, null, 2), "utf8");
  await rename(tmp, abs);
}

async function readManifestAt(dir: string): Promise<CrawlRunManifest | null> {
  try {
    const raw = await readFile(path.join(runAbsDir(dir), "run.json"), "utf8");
    return JSON.parse(raw) as CrawlRunManifest;
  } catch {
    return null;
  }
}

function effectiveStatus(m: CrawlRunManifest): CrawlRunManifest["status"] {
  if (m.status === "running" && Date.now() - new Date(m.updatedAt).getTime() > STALE_RUNNING_MS) {
    return "interrupted";
  }
  return m.status;
}

/** Persist stale "running" manifests as interrupted (server restart recovery). */
async function markStaleIfNeeded(m: CrawlRunManifest): Promise<CrawlRunManifest> {
  if (effectiveStatus(m) === "interrupted" && m.status === "running" && !active.has(m.id)) {
    m.status = "interrupted";
    m.finishedAt = m.finishedAt ?? new Date().toISOString();
    m.error =
      m.error ??
      "اجرای فرآیند ناتمام ماند (ری‌استارت سرور یا خطای غیرمنتظره). نتایج جزئی در پوشه اجرا موجود است.";
    try {
      await writeManifest(m);
    } catch {
      /* best effort */
    }
  }
  return m;
}

async function scanRunDirs(): Promise<string[]> {
  let days: string[] = [];
  try {
    days = (await readdir(DATA_ROOT)).filter((d) => DAY_DIR_RE.test(d)).sort((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const day of days) {
    let runs: string[] = [];
    try {
      runs = (await readdir(path.join(DATA_ROOT, day)))
        .filter((r) => r.startsWith("run-"))
        .sort((a, b) => b.localeCompare(a));
    } catch {
      continue;
    }
    for (const r of runs) out.push(`${day}/${r}`);
  }
  return out;
}

/** Latest runs (newest first, ordered by requestedAt), stale ones marked interrupted. */
export async function listRuns(limit = 25): Promise<CrawlRunManifest[]> {
  const dirs = await scanRunDirs();
  const out: CrawlRunManifest[] = [];
  for (const dir of dirs) {
    const m = await readManifestAt(dir);
    if (!m) continue;
    out.push(await markStaleIfNeeded(m));
    if (out.length >= 60) break; // read enough to sort reliably
  }
  out.sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
  return out.slice(0, limit);
}

export async function findRunDir(runId: string): Promise<string | null> {
  if (!RUN_ID_RE.test(runId)) return null;
  for (const dir of await scanRunDirs()) {
    if (dir.split("/")[1] === runId) return dir;
  }
  return null;
}

function jsonlItemSummary(row: Record<string, unknown>) {
  return {
    source: row.source,
    code: row.code,
    title: row.title,
    city: row.city ?? "",
    district: row.district ?? row.location ?? "",
    postedAt: row.postedAt ?? "",
    priceText: row.priceText ?? "",
    phones: Array.isArray(row.phones) ? row.phones : [],
    phoneStatus: row.phoneStatus ?? "",
    link: row.link ?? "",
    imageFiles: Array.isArray(row.imageFiles) ? row.imageFiles : [],
  };
}

export type RunDetail = CrawlRunManifest & { items: ReturnType<typeof jsonlItemSummary>[] };

export async function getRunDetail(runId: string): Promise<RunDetail | null> {
  const dir = await findRunDir(runId);
  if (!dir) return null;
  const m = await readManifestAt(dir);
  if (!m) return null;
  await markStaleIfNeeded(m);
  const items: ReturnType<typeof jsonlItemSummary>[] = [];
  if (m.jsonlFile) {
    try {
      const raw = await readFile(safeRunFilePath(dir, m.jsonlFile), "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim() || items.length >= 200) continue;
        try {
          items.push(jsonlItemSummary(JSON.parse(line)));
        } catch {
          /* skip malformed line */
        }
      }
    } catch {
      /* no log yet */
    }
  }
  return { ...m, items };
}

export type RunArtifact = { absPath: string; fileName: string };

export async function readRunArtifact(runId: string, kind: "excel" | "jsonl"): Promise<RunArtifact> {
  const dir = await findRunDir(runId);
  if (!dir) throw new ApiError(404, "اجرای موردنظر یافت نشد");
  const m = await readManifestAt(dir);
  if (!m) throw new ApiError(404, "اجرای موردنظر یافت نشد");
  if (kind === "excel") {
    if (!m.excelFile) {
      throw new ApiError(404, "برای این اجرا فایل اکسل تولید نشده است (هیچ آگهی بازیابی نشد یا اجرا ناتمام ماند)");
    }
    return { absPath: safeRunFilePath(dir, m.excelFile), fileName: m.excelFile };
  }
  if (!m.jsonlFile) throw new ApiError(404, "لاگ خام JSONL برای این اجرا موجود نیست");
  return { absPath: safeRunFilePath(dir, m.jsonlFile), fileName: m.jsonlFile };
}

export async function readRunImage(runId: string, fileName: string): Promise<RunArtifact> {
  const dir = await findRunDir(runId);
  if (!dir) throw new ApiError(404, "اجرای موردنظر یافت نشد");
  return { absPath: safeRunFilePath(dir, fileName, "images"), fileName };
}

// ─────────────────────────── run lifecycle ───────────────────────────

async function auditSafe(action: string, entityId: string, meta: unknown): Promise<void> {
  if (process.env.LEAD_CRAWLER_DISABLE_AUDIT === "1") return; // offline test suite
  try {
    const { audit } = await import("@/server/audit");
    await audit({ action, entity: "LeadCrawlerRun", entityId, meta });
  } catch {
    /* audit must never break a crawl */
  }
}

/** Exclusive across the process AND (best effort) across manifests on disk. */
async function ensureNoActiveRun(): Promise<void> {
  if (activeRunId && active.has(activeRunId)) {
    throw new ApiError(409, "یک اجرای خزنده هم‌اکنون در جریان است؛ ابتدا آن را تکمیل یا متوقف کنید.");
  }
  const dirs = await scanRunDirs();
  for (const dir of dirs.slice(0, 5)) {
    const m = await readManifestAt(dir);
    if (!m) continue;
    if (
      m.status === "running" &&
      !active.has(m.id) &&
      Date.now() - new Date(m.updatedAt).getTime() <= STALE_RUNNING_MS
    ) {
      throw new ApiError(409, `اجرای دیگری (${m.id}) در جریان است؛ تا تکمیل یا منقضی‌شدن آن صبر کنید.`);
    }
  }
}

export type ResolvedTargets = {
  divarCityIds: string[];
  divarCityLabel: string;
  divarCategory: string;
  sheypoorCityPath: string;
  sheypoorCategory: string;
};

export async function resolveTargets(input: RunInputParsed): Promise<ResolvedTargets> {
  const t: ResolvedTargets = {
    divarCityIds: [],
    divarCityLabel: "",
    divarCategory: input.category,
    sheypoorCityPath: "",
    sheypoorCategory: SHEYPOOR_CATEGORY_ALIASES[input.category] || input.category,
  };
  if (input.source === "divar" || input.source === "both") {
    const city = await findDivarCityExact(input.city);
    if (!city) {
      throw badRequest(
        `شهر دیوار «${input.city}» پیدا نشد. از جستجوی شهر در فرم استفاده کنید (اسلاگ انگلیسی مثل chalus یا نام فارسی مثل چالوس).`
      );
    }
    t.divarCityIds = [String(city.id)];
    t.divarCityLabel = `${city.name} (${city.slug}, id=${city.id})`;
    t.sheypoorCityPath = String(city.slug || input.city).toLowerCase();
  } else {
    t.sheypoorCityPath = input.city.trim().toLowerCase().replaceAll(/\s+/g, "-");
  }
  return t;
}

export type StartRunResult = { manifest: CrawlRunManifest; targets: ResolvedTargets };

export async function startRun(
  user: { id: string; phone: string; fullName: string | null },
  raw: unknown,
  deps: CrawlerDeps = realDeps
): Promise<StartRunResult> {
  const input = normalizeRunInput(raw);
  const targets = await resolveTargets(input);
  await ensureNoActiveRun();

  const today = deps.tehranToday();
  const stamp = deps.tehranStamp();
  const runId = newRunId(today, stamp);
  const dir = `${today}/${runId}`;
  const absDir = path.join(DATA_ROOT, dir);
  await mkdir(path.join(absDir, "images"), { recursive: true });

  const jsonlFile = `items-${stamp}.jsonl`;
  const manifest: CrawlRunManifest = {
    id: runId,
    status: "running",
    requestedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    finishedAt: null,
    requestedBy: { id: user.id, phone: user.phone, fullName: user.fullName },
    params: {
      source: input.source,
      city: input.city,
      category: input.category,
      divarCityId: targets.divarCityIds[0] ?? null,
      divarCityName: targets.divarCityLabel || null,
      divarCategory: targets.divarCategory,
      sheypoorCityPath: targets.sheypoorCityPath,
      sheypoorCategory: targets.sheypoorCategory,
      maxItems: input.maxItems,
      maxPages: input.maxPages,
      delayMs: input.delayMs,
      includeImages: input.includeImages,
      divarCookieProvided: Boolean(input.divarCookie),
    },
    dayDir: today,
    dir,
    excelFile: null,
    jsonlFile,
    progress: { phase: "init", collected: 0, processed: 0, total: 0, imagesSaved: 0 },
    result: null,
    error: null,
  };
  await writeManifest(manifest);
  void auditSafe("lead-crawler.run.start", runId, { params: manifest.params, day: today });

  const state = { cancel: false };
  active.set(runId, state);
  activeRunId = runId;

  void executeRun(manifest, input, targets, state, deps, input.divarCookie)
    .catch(async (e) => {
      manifest.status = "failed";
      manifest.error = e instanceof Error ? e.message.slice(0, 500) : String(e).slice(0, 500);
      manifest.finishedAt = new Date().toISOString();
      manifest.updatedAt = manifest.finishedAt;
      await writeManifest(manifest).catch(() => undefined);
      void auditSafe("lead-crawler.run.failed", runId, { error: manifest.error });
    })
    .finally(() => {
      active.delete(runId);
      if (activeRunId === runId) activeRunId = null;
    });

  return { manifest, targets };
}

export async function stopRun(runId: string): Promise<CrawlRunManifest> {
  const live = active.get(runId);
  const dir = await findRunDir(runId);
  const manifest = dir ? await readManifestAt(dir) : null;
  if (!manifest) throw new ApiError(404, "اجرای موردنظر یافت نشد");
  if (!live) {
    throw badRequest(
      "این اجرا در فرآیند فعلی سرور فعال نیست (تکمیل شده یا سرور ری‌استارت شده است). فهرست را بروزرسانی کنید."
    );
  }
  live.cancel = true;
  manifest.progress.phase = "stopping";
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(manifest);
  void auditSafe("lead-crawler.run.stop-requested", runId, null);
  return manifest;
}