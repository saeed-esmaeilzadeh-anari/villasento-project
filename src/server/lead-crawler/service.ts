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
 *    only fetched with the operator's OWN logged-in session; Sheypoor only
 *    shows what the ad itself publishes.
 *  - The Divar/Sheypoor cookies are kept in memory for the duration of one
 *    run and are never written to disk (the manifest only records
 *    `divarCookieProvided` / `sheypoorCookieProvided`).
 *
 * Why browser-assisted retrieval exists (2026-12):
 *  The server-side contact_info_v2 call is answered 404 by Divar's edge for
 *  datacenter egress IPs even with a perfectly valid session. Live probes:
 *  anonymous → 401 JSON LOGIN_REQUIRED (error_code 220001), malformed JWT →
 *  403 plain text "Jwt issuer is not configured" — NO failure mode returns
 *  404, so the production 404 is edge-level blocking of the server egress,
 *  not a session or contract problem. During extension runs the executor
 *  creates small in-memory contact tasks; the open admin panel performs the
 *  SAME request from the operator's own browser via the extension
 *  (CONTACT_FETCH) and posts the answer back. Server-side retrieval remains
 *  the bounded fallback and every classification stays honest.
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
import { writeJsonAtomic } from "../../../scripts/lead-crawler/lib/atomic-file.mjs";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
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
  inspectDivarSession,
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
    sheypoorCookieProvided?: boolean; // session presence flag only — never the cookie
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
  ): Promise<{ phones: string[]; reason: string; diagnostics?: unknown }>;
  searchSheypoor(opts: {
    cityPath: string;
    category: string;
    page?: number;
    timeoutMs?: number;
  }): Promise<{ rows: LeadRow[]; url?: string; notFound?: boolean }>;
  fetchSheypoorDetail(
    adUrl: string,
    opts?: { timeoutMs?: number; expectedAdId?: string; expectedTitle?: string; fallbackListing?: LeadRow | null; sheypoorCookie?: string }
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
  // The writer serializes all updates for this path, retries transient Windows
  // EPERM/EACCES/EBUSY rename locks, and falls back to a direct overwrite only
  // after retries. This covers progress updates racing with stop/recovery API writes.
  await writeJsonAtomic(abs, m);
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
  // Merge persisted repair answers (browser-assisted re-retrieval) over the
  // raw items so the «مشاهده آگهی‌ها» list shows the recovered numbers too.
  const repairs = await readRepairRecords(dir);
  for (const it of items) {
    const rec = repairs.get(`${it.source}:${it.code}`);
    if (rec?.phones?.length && !it.phones.length) {
      it.phones = rec.phones;
      it.phoneStatus = "ok";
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

type ExtensionIntent = { user: { id: string; phone: string; fullName: string | null }; input: Omit<RunInputParsed, "divarCookie">; expiresAt: number; adCode: string | null };
const extensionIntents = new Map<string, ExtensionIntent>();

/** One-time, short-lived bridge challenge. Cookie is supplied only when the run starts. */
export function createDivarExtensionIntent(user: ExtensionIntent["user"], raw: unknown): { intentId: string; expiresInSeconds: number } {
  const rawObj = (raw ?? {}) as Record<string, unknown>;
  // Optional single-ad diagnostic intent (manual «تشخیص وضعیت تماس» action).
  const adCodeRaw = typeof rawObj.adCode === "string" ? rawObj.adCode.trim() : "";
  const adCode = /^[A-Za-z0-9-]{4,40}$/.test(adCodeRaw) ? adCodeRaw : null;
  const input = normalizeRunInput({ ...rawObj, divarCookie: undefined });
  // source="sheypoor" is allowed: the extension then relays the Sheypoor
  // session only (Sheypoor reveals full phones to logged-in visitors).
  const now = Date.now();
  for (const [key, value] of extensionIntents) if (value.expiresAt <= now) extensionIntents.delete(key);
  const intentId = randomBytes(32).toString("base64url");
  extensionIntents.set(intentId, { user, input: { ...input, divarCookie: undefined } as Omit<RunInputParsed, "divarCookie">, expiresAt: now + 90_000, adCode });
  return { intentId, expiresInSeconds: 90 };
}

// ───────────────────── browser-assisted contact tasks ─────────────────────
// The server-side contact_info_v2 call is answered 404 by Divar's edge for
// datacenter egress (verified live in 2026-12: anonymous → 401 JSON
// LOGIN_REQUIRED error_code 220001, malformed JWT → 403 plain text "Jwt
// issuer is not configured"; NO failure mode returns 404 — so the production
// 404 is edge-level blocking of the server egress IP, not a session/contract
// problem). During extension runs the executor creates small in-memory
// tasks; the open admin panel picks them up, performs the SAME request from
// the operator's own browser via the extension (CONTACT_FETCH) and posts the
// result back. If the panel is closed or the answer does not arrive in time,
// the executor falls back to the classic server-side retrieval — every
// classification stays honest either way.

type ContactTask = {
  id: string;
  kind: "divar" | "sheypoor";
  token: string; // divar: ad token (e.g. gam2z9EK) — sheypoor: numeric ad id
  contactUuid: string | null; // divar only
  link: string | null; // sheypoor only: ad page URL fetched from the browser
  repair: boolean; // created by the list-view repair action (no executor waiting)
  createdAt: number;
  dispatchedAt: number | null;
  result: { phones: string[]; reason: string; diagnostics?: unknown } | null;
};

const contactTasksByRun = new Map<string, Map<string, ContactTask>>();
const CONTACT_TASK_TTL_MS = 15 * 60_000;
const CONTACT_TASK_REPULL_MS = 8_000;
const BROWSER_ASSIST_WAIT_MS = 15_000;
// Once a browser answer HAS arrived for a run, later tasks keep the full wait;
// when the panel never answered (closed page), later tasks wait only briefly
// so a run without the panel does not stall 15 s per ad on a blocked fallback.
const BROWSER_ASSIST_SILENT_WAIT_MS = 4_000;
/** runId → the browser answered at least once (drives the adaptive wait). */
const browserAssistAlive = new Map<string, boolean>();

function pruneContactTasks(now = Date.now()): void {
  for (const [runId, tasks] of contactTasksByRun) {
    for (const [id, task] of tasks) {
      if (now - task.createdAt > CONTACT_TASK_TTL_MS) tasks.delete(id);
    }
    if (tasks.size === 0) contactTasksByRun.delete(runId);
  }
}

/** Register one pending browser-assist task per ad (idempotent per kind+token). */
function createContactTask(
  runId: string,
  kind: "divar" | "sheypoor",
  token: string,
  opts: { contactUuid?: string | null; link?: string | null; repair?: boolean } = {}
): string {
  pruneContactTasks();
  let tasks = contactTasksByRun.get(runId);
  if (!tasks) {
    tasks = new Map();
    contactTasksByRun.set(runId, tasks);
  }
  for (const task of tasks.values()) {
    if (task.kind === kind && task.token === token && !task.result) return task.id;
  }
  const id = randomBytes(8).toString("hex");
  tasks.set(id, {
    id,
    kind,
    token,
    contactUuid: opts.contactUuid || null,
    link: opts.link || null,
    repair: Boolean(opts.repair),
    createdAt: Date.now(),
    dispatchedAt: null,
    result: null,
  });
  return id;
}

/** Panel poll: claim up to `limit` pending tasks (re-claimable after 8 s). */
export function pullContactTasks(
  runId: string,
  limit = 2
): { id: string; kind: "divar" | "sheypoor"; token: string; contactUuid: string; link: string | null }[] {
  if (!/^run-[A-Za-z0-9-]{8,60}$/.test(runId)) return [];
  const tasks = contactTasksByRun.get(runId);
  if (!tasks) return [];
  const now = Date.now();
  const out: { id: string; kind: "divar" | "sheypoor"; token: string; contactUuid: string; link: string | null }[] = [];
  for (const task of tasks.values()) {
    if (out.length >= limit) break;
    if (task.result) continue;
    if (task.dispatchedAt && now - task.dispatchedAt < CONTACT_TASK_REPULL_MS) continue;
    task.dispatchedAt = now;
    out.push({ id: task.id, kind: task.kind, token: task.token, contactUuid: task.contactUuid ?? "", link: task.link ?? null });
  }
  return out;
}

/** Total unresolved tasks for a run (drives the panel's repair loop). */
export function countPendingContactTasks(runId: string): number {
  if (!/^run-[A-Za-z0-9-]{8,60}$/.test(runId)) return 0;
  const tasks = contactTasksByRun.get(runId);
  if (!tasks) return 0;
  let n = 0;
  for (const task of tasks.values()) if (!task.result) n++;
  return n;
}

// ── list-view phone repair (the «مشاهده آگهی‌ها» numbers) ──
// A finished run keeps every row it collected, including rows whose phone
// retrieval failed (server-side 404 / masked-only detail). The repair action
// turns those rows back into browser-assist tasks: the open panel re-issues
// each contact request from the operator's own browser and the answer is
// appended to phones-repair.jsonl, which getRunDetail merges over the items.
// Phones are the product and belong in the run folder; diagnostics stay
// metadata-only and no cookie is ever persisted.

const REPAIR_FILE = "phones-repair.jsonl";

type RepairRecord = {
  source: "divar" | "sheypoor";
  code: string;
  phones: string[];
  reason: string;
  at: string;
};

function appendRepairRecord(dir: string, rec: RepairRecord): void {
  try {
    appendFileSync(safeRunFilePath(dir, REPAIR_FILE), JSON.stringify(rec) + "\n");
  } catch {
    /* logging must never abort the repair */
  }
}

async function readRepairRecords(dir: string): Promise<Map<string, RepairRecord>> {
  const out = new Map<string, RepairRecord>();
  try {
    const raw = await readFile(safeRunFilePath(dir, REPAIR_FILE), "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line) as RepairRecord;
        if (rec?.code && (rec.source === "divar" || rec.source === "sheypoor")) {
          out.set(`${rec.source}:${rec.code}`, rec); // latest record wins
        }
      } catch {
        /* skip malformed line */
      }
    }
  } catch {
    /* no repair file yet */
  }
  return out;
}

/** Merge persisted repair answers over the raw run rows (in memory). */
async function loadRowsWithRepairs(dir: string, jsonlFile: string): Promise<LeadRow[]> {
  const rows: LeadRow[] = [];
  try {
    const raw = await readFile(safeRunFilePath(dir, jsonlFile), "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        rows.push(JSON.parse(line) as LeadRow);
      } catch {
        /* skip malformed line */
      }
    }
  } catch {
    /* no log yet */
  }
  const repairs = await readRepairRecords(dir);
  for (const row of rows) {
    const rec = repairs.get(`${row.source}:${row.code}`);
    if (rec?.phones?.length && !row.phones?.length) {
      row.phones = rec.phones;
      row.phoneStatus = "ok";
    }
  }
  return rows;
}

/** Regenerate the Excel from merged rows once every repair task is answered. */
async function regenerateExcelAfterRepair(runId: string, dir: string): Promise<boolean> {
  const m = await readManifestAt(dir);
  if (!m?.jsonlFile) return false;
  const rows = await loadRowsWithRepairs(dir, m.jsonlFile);
  if (!rows.length || !rows.some((r) => r.phones?.length)) return false;
  const xlsxName =
    sanitizeForFile(`leads-${m.params.source}-${m.params.city}-${m.params.category}`) +
    `-repaired-${tehranStamp()}.xlsx`;
  await writeLeadsXlsx(path.join(runAbsDir(dir), xlsxName), rows, { runId, repaired: true });
  m.excelFile = xlsxName;
  m.updatedAt = new Date().toISOString();
  await writeManifest(m);
  return true;
}

export type RepairStartResult = { created: number; alreadyOk: number; skipped: number };

/**
 * Queue browser-assist tasks for every run row that has no phone yet.
 * Divar rows: token = row code (identical on Divar), fresh contact_uuid is
 * resolved best-effort from the public post endpoint. Sheypoor rows: the
 * browser fetches the ad page itself with the visitor's own session.
 */
export async function startRepairTasks(runId: string, maxRows = 40): Promise<RepairStartResult> {
  const dir = await findRunDir(runId);
  if (!dir) throw new ApiError(404, "اجرای موردنظر یافت نشد");
  const m = await readManifestAt(dir);
  if (!m) throw new ApiError(404, "اجرای موردنظر یافت نشد");
  if (!m.jsonlFile) throw new ApiError(404, "این اجرا فهرست آگهی ندارد");
  const rows = await loadRowsWithRepairs(dir, m.jsonlFile);
  if (!rows.length) throw new ApiError(404, "فهرست آگهی این اجرا خالی است");
  const existing = [...(contactTasksByRun.get(runId)?.values() ?? [])];
  let created = 0;
  let alreadyOk = 0;
  let skipped = 0;
  for (const row of rows) {
    if (created >= maxRows) break;
    const source = row.source === "sheypoor" ? "sheypoor" : row.source === "divar" ? "divar" : null;
    const code = String(row.code ?? "").trim();
    if (!source || !code) {
      skipped++;
      continue;
    }
    if (row.phones?.length) {
      alreadyOk++;
      continue;
    }
    if (existing.some((t) => t.kind === source && t.token === code && !t.result)) {
      skipped++;
      continue;
    }
    if (source === "divar") {
      let contactUuid: string | null = null;
      try {
        const post = await realDeps.fetchDivarPost(code, { timeoutMs: 20_000 });
        if (post.status === "ok") contactUuid = post.contactUuid ?? null;
        else {
          skipped++; // ad gone — the panel would only learn the same thing
          continue;
        }
      } catch {
        /* best-effort: the browser contract works without the uuid too */
      }
      createContactTask(runId, "divar", code, { contactUuid, repair: true });
      created++;
      await sleep(400); // gentle on the public detail endpoint
    } else {
      const link = String(row.link ?? "");
      if (!/^https:\/\/([a-z0-9-]+\.)*sheypoor\.com\//i.test(link)) {
        skipped++; // no safe ad URL recorded — nothing to fetch from the browser
        continue;
      }
      createContactTask(runId, "sheypoor", code, { link, repair: true });
      created++;
    }
  }
  void auditSafe("lead-crawler.repair.start", runId, { created, alreadyOk, skipped });
  return { created, alreadyOk, skipped };
}

/** Panel answers: store browser retrieval results for the executor + repair log. */
export async function pushContactResults(
  runId: string,
  results: { id: string; token: string; phones: string[]; reason: string; responseType?: string | null; httpStatus?: number | null }[]
): Promise<{ stored: number; repairAppended: number; excelRegenerated: boolean }> {
  const empty = { stored: 0, repairAppended: 0, excelRegenerated: false };
  if (!/^run-[A-Za-z0-9-]{8,60}$/.test(runId)) return empty;
  const tasks = contactTasksByRun.get(runId);
  if (!tasks) return empty;
  const dir = await findRunDir(runId);
  let stored = 0;
  let repairAppended = 0;
  for (const r of results ?? []) {
    const task = tasks.get(String(r?.id ?? ""));
    if (!task || task.token !== String(r?.token ?? "")) continue;
    task.result = {
      phones: Array.isArray(r.phones) ? r.phones.map(String).slice(0, 5) : [],
      reason: String(r.reason ?? "error"),
      diagnostics: { httpStatus: r.httpStatus ?? null, responseType: r.responseType ?? null },
    };
    stored++;
    if (!task.repair) browserAssistAlive.set(runId, true);
    if (task.repair && dir) {
      // The visible product for already-finished runs: the retrieved numbers
      // are persisted next to the run rows they belong to.
      appendRepairRecord(dir, {
        source: task.kind,
        code: task.token,
        phones: task.result.phones,
        reason: task.result.reason,
        at: new Date().toISOString(),
      });
      repairAppended++;
    }
  }
  // Excel regeneration happens once the last pending answer of the batch is in.
  let excelRegenerated = false;
  if (dir && repairAppended > 0 && countPendingContactTasks(runId) === 0) {
    try {
      excelRegenerated = await regenerateExcelAfterRepair(runId, dir);
    } catch {
      excelRegenerated = false;
    }
  }
  return { stored, repairAppended, excelRegenerated };
}

/** Bounded wait for the panel/extension to answer one contact task. */
async function waitForContactResult(
  runId: string,
  taskId: string
): Promise<{ phones: string[]; reason: string; diagnostics?: unknown } | null> {
  // Full wait while the browser path is known to answer; short wait when the
  // panel has never answered (closed page) so the run is not stalled per ad.
  const timeoutMs = browserAssistAlive.get(runId)
    ? BROWSER_ASSIST_WAIT_MS
    : BROWSER_ASSIST_SILENT_WAIT_MS;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = contactTasksByRun.get(runId)?.get(taskId);
    if (!task) return null;
    if (task.result) return task.result;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return null;
}

/**
 * Sheypoor session relay — same concept as the Divar allowlist but
 * name-based: only auth-looking cookie names (session/token/auth/...) are
 * accepted; analytics cookies never leave the browser. Values stay in
 * process memory for one run and are never persisted.
 */
const SHEYPOOR_COOKIE_NAME_RE = /(?:session|token|auth|login|remember|sid|jwt|user)/i;

function sanitizeSheypoorCookie(raw: string): string {
  return String(raw ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      const i = part.indexOf("=");
      return i > 0 && i < 260 && part.length <= 900 && SHEYPOOR_COOKIE_NAME_RE.test(part.slice(0, i).trim());
    })
    .slice(0, 30)
    .join("; ")
    .slice(0, 4_000);
}

/** Result of consuming a bridge intent: a started crawl, or a single-ad diagnostic. */
export type ExtensionCompletionResult =
  | (StartRunResult & { diagnostic: null })
  | { manifest: null; targets: null; diagnostic: DivarDiagnosticResult };

/**
 * Consume the challenge once and keep the allowlisted session only in process
 * memory. The cookie-name allowlist MUST mirror the extension's
 * (extension/divar-session-bridge/service-worker.js): the CURRENT Divar web
 * session rides on the `token` cookie (+ `did` device id), while
 * SuperTokens-era sessions use `sAccessToken`/`sFrontToken`. Dropping
 * `token`/`did` here silently forced every extension run onto the legacy
 * contact contract — one of the earlier contact failures.
 */
export async function completeDivarExtensionRun(
  intentId: string,
  rawCookie: string,
  rawSheypoorCookie = ""
): Promise<ExtensionCompletionResult> {
  const intent = extensionIntents.get(intentId);
  extensionIntents.delete(intentId);
  if (!intent || intent.expiresAt <= Date.now()) throw new ApiError(410, "درخواست اتصال افزونه منقضی شده است؛ دوباره تلاش کنید.");
  if (typeof rawCookie !== "string" || rawCookie.length > 4_000 || /[\r\n]/.test(rawCookie)) {
    throw badRequest("اطلاعات نشست افزونه معتبر نیست.");
  }
  const allowed = new Set(["token", "did", "sAccessToken", "sFrontToken", "player_id"]);
  const safePairs = rawCookie.split(";").map((part) => part.trim()).filter((part) => {
    const i = part.indexOf("=");
    return i > 0 && allowed.has(part.slice(0, i).trim());
  });
  const cookie = safePairs.join("; ");
  // Sheypoor-only runs do not need a Divar session; mixed/Divar runs do.
  if (intent.input.source !== "sheypoor" && !safePairs.some((part) => part.startsWith("token=") || part.startsWith("sAccessToken="))) {
    throw new ApiError(401, "نشست دیوار در مرورگر پیدا نشد؛ ابتدا وارد حساب دیوار شوید.");
  }
  // Privacy-safe session inspection (names/expiry only — never values):
  // an expired session is refused up-front and never silently replaces a
  // valid one, and no request is wasted on a dead session.
  const session = inspectDivarSession(cookie);
  if (intent.input.source !== "sheypoor" && session.sessionExpired) {
    throw new ApiError(
      401,
      "نشست دیوار منقضی شده است؛ در مرورگر وارد حساب دیوار شوید، اتصال افزونه را دوباره برقرار کنید و سپس اجرا را آغاز کنید."
    );
  }
  // Sheypoor session relay: sanitized, in-memory only, never persisted.
  const sheypoorCookie = sanitizeSheypoorCookie(rawSheypoorCookie);

  if (intent.adCode) {
    const diagnostic = await runDivarContactDiagnostic(intent.adCode, cookie);
    return { manifest: null, targets: null, diagnostic };
  }
  return {
    ...(await startRun(intent.user, { ...intent.input, divarCookie: cookie }, realDeps, {
      sheypoorCookie,
      // Browser assist is enabled for EVERY extension-started run: Divar rows
      // get contact tasks (the server contract is edge-blocked) and Sheypoor
      // rows fall back to browser page retrieval when the relayed session
      // yields nothing (masked-only detail).
      extensionAssist: true,
    })),
    diagnostic: null,
  };
}

// ───────────────────── Divar contact diagnostics (privacy-safe) ─────────────────────

export type DivarContactDiagnostics = {
  httpStatus: number | null;
  responseType: string | null;
  errorCode: string | null;
  authRecognized: boolean | null;
  sessionExpired: boolean;
  captcha: boolean;
  contactActionAvailable: boolean | null;
  contract: string | null;
  restricted: boolean;
};

export type DivarDiagnosticResult = {
  adCode: string;
  postFound: boolean;
  contactActionAvailable: boolean | null;
  phonesFound: number; // count only
  phones: string[]; // shown to the operator on their explicit request — never persisted in diagnostics/logs
  classification: string;
  messageFa: string;
  diagnostics: DivarContactDiagnostics | null;
};

/** Persian text for every contact classification the engine reports. */
export const DIVAR_PHONE_STATUS_FA: Record<string, string> = {
  ok: "شماره تماس دریافت شد.",
  login_required: "ورود مجدد به حساب دیوار لازم است.",
  session_expired: "نشست دیوار منقضی شده است؛ در مرورگر وارد حساب دیوار شوید و اتصال افزونه را دوباره برقرار کنید.",
  captcha_required: "دیوار درخواست تأیید انسانی (کپچا) کرده است؛ در مرورگر وارد دیوار شوید و کپچا را تأیید کنید.",
  rate_limited: "محدودیت موقت درخواست اعمال شده است؛ چند دقیقه دیگر تلاش کنید.",
  contact_not_available: "اطلاعات تماس این آگهی در دسترس نیست.",
  contact_restricted: "دسترسی به سرویس تماس توسط دیوار رد شده است (HTTP 403).",
  unknown_access_denied: "دسترسی به سرویس تماس بدون توضیح رد شد (HTTP 403).",
  endpoint_contract_mismatch: "سرویس تماس دیوار پاسخ ۴۰۴ داد؛ قرارداد درخواست یا نشست احراز هویت با نسخه فعلی دیوار هم‌خوان نیست.",
  ad_unavailable: "آگهی یا اطلاعات تماس دیگر در دسترس نیست (HTTP 410).",
  no_contact: "اطلاعات تماس این آگهی در دسترس نیست (بدون دکمه تماس).",
  not_available: "اطلاعات تماس این آگهی در دسترس نیست.",
  error: "خطای غیرمنتظره در دریافت اطلاعات تماس.",
};

/** Account-level outcomes that must stop ALL further contact requests in a run. */
const DIVAR_SESSION_LEVEL_STOP_FA: Record<string, string> = {
  login_required: "دیوار: نشست معتبر یافت نشد — درخواست‌های تماس برای بقیه آگهی‌ها ارسال نمی‌شود (ورود مجدد لازم است).",
  session_expired: "دیوار: نشست منقضی شده است — درخواست‌های تماس برای بقیه آگهی‌ها ارسال نمی‌شود؛ در مرورگر وارد حساب دیوار شوید و دوباره متصل کنید.",
  captcha_required: "دیوار: درخواست تأیید انسانی (کپچا) — دریافت شماره متوقف شد؛ در مرورگر وارد دیوار شوید و کپچا را تأیید کنید.",
  rate_limited: "دیوار: محدودیت موقت درخواست (HTTP 429) — درخواست تماس بعدی ارسال نمی‌شود؛ بعداً تلاش کنید.",
  contact_restricted: "دیوار: دسترسی به سرویس تماس این حساب رد شد (HTTP 403) — درخواست تماس بعدی ارسال نمی‌شود.",
  unknown_access_denied: "دیوار: دسترسی به سرویس تماس بدون توضیح رد شد (HTTP 403) — درخواست تماس بعدی ارسال نمی‌شود.",
};

/**
 * One-shot manual diagnostic for a single ad code the operator can open in
 * their own logged-in browser. Runs the engine's REAL fetch path once and
 * returns a privacy-safe classification: cookie/token/OTP values are never
 * read into the result. Retrieved phone numbers ARE returned to the panel on
 * the operator's explicit request (they are never written to diagnostics
 * logs) — the operator asked to see the numbers this panel retrieves.
 */
export async function runDivarContactDiagnostic(adCode: string, cookie: string): Promise<DivarDiagnosticResult> {
  const base: DivarDiagnosticResult = {
    adCode,
    postFound: false,
    contactActionAvailable: null,
    phonesFound: 0,
    phones: [],
    classification: "error",
    messageFa: "",
    diagnostics: null,
  };
  const session = inspectDivarSession(cookie);
  if (!session.hasCurrentSession && !session.hasLegacySession) {
    return { ...base, classification: "login_required", messageFa: DIVAR_PHONE_STATUS_FA.login_required };
  }
  if (session.sessionExpired) {
    return { ...base, classification: "session_expired", messageFa: DIVAR_PHONE_STATUS_FA.session_expired };
  }
  let post;
  try {
    post = await realDeps.fetchDivarPost(adCode, { timeoutMs: 30_000 });
  } catch (e) {
    if (e instanceof BlockedError) {
      const cls = e.status === 429 ? "rate_limited" : "contact_restricted";
      return { ...base, classification: cls, messageFa: DIVAR_PHONE_STATUS_FA[cls] };
    }
    return { ...base, classification: "error", messageFa: `خطا در خواندن آگهی: ${errMsg(e).slice(0, 160)}` };
  }
  if (post.status !== "ok") {
    const cls = post.status === "not_found" ? "contact_not_available" : post.status === "deleted" ? "ad_unavailable" : "error";
    return { ...base, classification: cls, messageFa: DIVAR_PHONE_STATUS_FA[cls] ?? DIVAR_PHONE_STATUS_FA.error };
  }
  base.postFound = true;
  base.contactActionAvailable = !post.hideContact && Boolean(post.contactUuid);
  if (post.hideContact || !post.contactUuid) {
    return { ...base, classification: "no_contact", messageFa: DIVAR_PHONE_STATUS_FA.no_contact };
  }
  try {
    const cRes = await realDeps.fetchDivarPhones(adCode, post.contactUuid, cookie, { timeoutMs: 30_000 });
    return {
      ...base,
      phonesFound: cRes.phones.length,
      phones: cRes.phones,
      classification: cRes.reason,
      messageFa: cRes.reason === "ok" ? DIVAR_PHONE_STATUS_FA.ok : DIVAR_PHONE_STATUS_FA[cRes.reason] ?? cRes.reason,
      diagnostics: (cRes.diagnostics ?? null) as DivarContactDiagnostics | null,
    };
  } catch (e) {
    if (e instanceof BlockedError) {
      const cls = e.status === 429 ? "rate_limited" : "contact_restricted";
      return { ...base, classification: cls, messageFa: DIVAR_PHONE_STATUS_FA[cls] };
    }
    return { ...base, classification: "error", messageFa: `خطا در دریافت تماس: ${errMsg(e).slice(0, 160)}` };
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
  deps: CrawlerDeps = realDeps,
  opts: { sheypoorCookie?: string; extensionAssist?: boolean } = {}
): Promise<StartRunResult> {
  const input = normalizeRunInput(raw);
  // Pre-flight session check for a manually supplied cookie: an expired Divar
  // session is refused up-front (privacy-safe inspection — names/expiry only)
  // instead of failing on every single contact request mid-run.
  if (input.divarCookie && inspectDivarSession(input.divarCookie).sessionExpired) {
    throw new ApiError(401, "نشست دیوار منقضی شده است؛ در مرورگر وارد حساب دیوار شوید و دوباره تلاش کنید.");
  }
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
      sheypoorCookieProvided: Boolean(opts.sheypoorCookie),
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

  void executeRun(manifest, input, targets, state, deps, input.divarCookie, {
    sheypoorCookie: opts.sheypoorCookie ?? "",
    extensionAssist: Boolean(opts.extensionAssist),
  })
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

// ───────────────────────────── executor ─────────────────────────────

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function executeRun(
  manifest: CrawlRunManifest,
  input: RunInputParsed,
  targets: ResolvedTargets,
  state: { cancel: boolean },
  deps: CrawlerDeps,
  divarCookie: string,
  opts: { sheypoorCookie?: string; extensionAssist?: boolean } = {}
): Promise<void> {
  const { sheypoorCookie = "", extensionAssist = false } = opts;
  const absDir = runAbsDir(manifest.dir);
  const rows: LeadRow[] = [];
  const result: NonNullable<CrawlRunManifest["result"]> = {
    leads: 0,
    phonesOk: 0,
    imagesSaved: 0,
    stopped: false,
    blocked: { divar: false, sheypoor: false },
    perSource: { divar: 0, sheypoor: 0 },
    errors: [],
  };
  const jsonlAbs = path.join(absDir, manifest.jsonlFile ?? "items.jsonl");

  const pushError = (msg: string) => {
    if (result.errors.length < MAX_MANIFEST_ERRORS) result.errors.push(msg.slice(0, 220));
  };
  const setPhase = async (phase: string) => {
    manifest.progress.phase = phase;
    manifest.updatedAt = new Date().toISOString();
    await writeManifest(manifest);
  };
  const touch = async (patch?: Partial<RunProgress>) => {
    Object.assign(manifest.progress, patch ?? {});
    manifest.updatedAt = new Date().toISOString();
    await writeManifest(manifest);
  };
  const appendRow = (row: LeadRow) => {
    rows.push(row);
    try {
      appendFileSync(jsonlAbs, JSON.stringify(row) + "\n");
    } catch {
      /* logging must never abort the crawl */
    }
  };

  const timeoutDivar = 30_000;
  const timeoutSheypoor = 45_000;

  // ── Divar ──
  if (input.source === "divar" || input.source === "both") {
    await setPhase("divar.search");
    const candidates: { token: string; title: string; priceText?: string; district?: string }[] = [];
    const seen = new Set<string>();
    let lastPostDate: string | null = null;
    for (let page = 1; page <= input.maxPages; page++) {
      if (state.cancel) break;
      let pageRes;
      try {
        pageRes = await deps.searchDivarPosts({
          cityIds: targets.divarCityIds,
          category: targets.divarCategory,
          lastPostDate,
          timeoutMs: timeoutDivar,
        });
      } catch (e) {
        if (e instanceof BlockedError) {
          result.blocked.divar = true;
          pushError("دیوار: دسترسی مسدود شد (HTTP 403/429) — جستجو متوقف شد. بعداً دوباره تلاش کنید.");
          break;
        }
        pushError(`دیوار: خطای جستجو صفحه ${page}: ${errMsg(e)}`);
        break;
      }
      for (const r of pageRes.rows) {
        if (seen.has(r.token)) continue;
        seen.add(r.token);
        if (candidates.length >= input.maxItems) break;
        candidates.push(r);
      }
      await touch({ collected: candidates.length });
      if (candidates.length >= input.maxItems || !pageRes.hasNextPage || !pageRes.lastPostDate) break;
      lastPostDate = pageRes.lastPostDate;
      await deps.sleep(input.delayMs);
    }

    await setPhase("divar.details");
    await touch({ total: candidates.length, collected: candidates.length });
    let i = 0;
    let stopDivarPhoneRequests = false;
    for (const cand of candidates) {
      i++;
      if (state.cancel) {
        result.stopped = true;
        break;
      }
      await deps.sleep(input.delayMs);
      let post;
      try {
        post = await deps.fetchDivarPost(cand.token, { timeoutMs: timeoutDivar });
      } catch (e) {
        if (e instanceof BlockedError) {
          // 403/429 on the detail page is account-level blocking: stop reading
          // details entirely instead of hammering the blocked endpoint.
          result.blocked.divar = true;
          pushError(
            `دیوار: دسترسی به جزئیات آگهی مسدود شد (HTTP ${e.status}) — ادامه خواندن جزئیات متوقف شد. بعداً دوباره تلاش کنید.`
          );
          break;
        }
        pushError(`دیوار ${cand.token}: خطای جزئیات: ${errMsg(e)}`);
        continue;
      }
      if (post.status !== "ok") {
        if (post.status === "error") pushError(`دیوار ${cand.token}: ${post.error || post.status}`);
        continue; // not_found / deleted / error — skip like the CLI
      }
      if (!post.code || !post.title) continue; // aggregated/multi-unit project pages

      let phones: string[] = [];
      let phoneStatus = "not_available";
      if (post.hideContact) phoneStatus = "no_contact";
      else if (!post.contactUuid && !/(?:^|;\s*)token=/.test(divarCookie)) phoneStatus = "no_contact";
      else if (stopDivarPhoneRequests) phoneStatus = "skipped_session_restricted";
      else if (!divarCookie) phoneStatus = "login_required";
      else {
        try {
          let cRes: { phones: string[]; reason: string; diagnostics?: unknown } | null = null;
          if (extensionAssist) {
            // Browser-assisted retrieval: the real contact request is issued
            // from the operator's own browser (own session + own IP). Bounded
            // wait; the server-side call remains the fallback when no answer
            // arrives (panel closed). A browser classification is authoritative
            // and is never retried server-side (no double requests, no repeated
            // restricted requests).
            const taskId = createContactTask(manifest.id, "divar", post.token, {
              contactUuid: post.contactUuid ?? null,
            });
            cRes = await waitForContactResult(manifest.id, taskId);
          }
          if (!cRes) {
            cRes = await deps.fetchDivarPhones(post.token, post.contactUuid, divarCookie, {
              timeoutMs: timeoutDivar,
            });
          }
          phones = cRes.phones;
          phoneStatus = cRes.reason;
          const stopFa = DIVAR_SESSION_LEVEL_STOP_FA[cRes.reason];
          if (stopFa) {
            // Account-level outcome (403/429/captcha/expired session): stop ALL
            // further contact requests for this run. No batch retry, no repeated
            // blocked requests — the crawl itself (titles, details, images)
            // continues and every remaining row records why it was skipped.
            stopDivarPhoneRequests = true;
            result.blocked.divar = true;
            pushError(stopFa);
          }
          await deps.sleep(input.delayMs);
        } catch (e) {
          if (e instanceof BlockedError) {
            phoneStatus = e.status === 429 ? "rate_limited" : "contact_restricted";
            stopDivarPhoneRequests = true;
            result.blocked.divar = true;
            pushError(
              e.status === 429
                ? "دیوار: محدودیت موقت درخواست (HTTP 429)؛ درخواست تماس دیگری ارسال نمی‌شود."
                : "دیوار: دسترسی به سرویس تماس مسدود شد (HTTP 403)؛ درخواست تماس دیگری ارسال نمی‌شود."
            );
          } else {
            phoneStatus = "error";
            pushError(`دیوار ${post.code}: خطای دریافت تماس: ${errMsg(e)}`);
          }
        }
      }

      let imageFiles: string[] = [];
      if (input.includeImages && post.images?.length) {
        try {
          imageFiles = await deps.saveAdImages({
            urls: post.images,
            source: "divar",
            code: post.code,
            dayDir: absDir,
            delayMs: Math.min(400, input.delayMs),
          });
        } catch (e) {
          pushError(`دیوار ${post.code}: خطای ذخیره عکس: ${errMsg(e)}`);
        }
      }
      result.imagesSaved += imageFiles.length;

      appendRow({
        source: "divar",
        code: post.code,
        title: post.title,
        city: post.city,
        district: post.district || cand.district,
        category: post.category,
        postedAt: post.postedAt,
        priceText: post.priceText || cand.priceText,
        priceAmount: post.priceAmount ?? null,
        description: post.description,
        attributes: post.attributes,
        phones,
        phoneStatus,
        link: post.link,
        images: post.images,
        imageFiles,
      });
      result.perSource.divar++;
      await touch({ processed: i, imagesSaved: result.imagesSaved });
    }
  }

  // ── Sheypoor ──
  if ((input.source === "sheypoor" || input.source === "both") && !result.stopped) {
    await setPhase("sheypoor.search");
    const candidates: LeadRow[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= input.maxPages; page++) {
      if (state.cancel) break;
      let pageRes;
      try {
        pageRes = await deps.searchSheypoor({
          cityPath: targets.sheypoorCityPath,
          category: targets.sheypoorCategory,
          page,
          timeoutMs: timeoutSheypoor,
        });
      } catch (e) {
        if (e instanceof BlockedError) {
          result.blocked.sheypoor = true;
          pushError("شیپور: دسترسی مسدود شد (HTTP 403/429) — جستجو متوقف شد.");
          break;
        }
        pushError(`شیپور: خطای جستجو صفحه ${page}: ${errMsg(e)}`);
        break;
      }
      if (pageRes.notFound) {
        pushError(
          `شیپور: ترکیب شهر/دسته «${targets.sheypoorCityPath}/${targets.sheypoorCategory}» معتبر نیست (HTTP 404). اسلاگ شهر/دسته شیپور را بررسی کنید.`
        );
        break;
      }
      const fresh = pageRes.rows.filter((r) => r.code && !seen.has(r.code));
      fresh.forEach((r) => seen.add(r.code));
      for (const r of fresh) {
        if (candidates.length >= input.maxItems) break;
        candidates.push(r);
      }
      await touch({ collected: candidates.length });
      if (candidates.length >= input.maxItems || fresh.length === 0) break;
      await deps.sleep(input.delayMs);
    }

    await setPhase("sheypoor.details");
    await touch({ total: candidates.length, collected: candidates.length });
    let i = 0;
    for (const cand of candidates) {
      i++;
      if (state.cancel) {
        result.stopped = true;
        break;
      }
      await deps.sleep(input.delayMs);
      let detail;
      try {
        detail = await deps.fetchSheypoorDetail(cand.link || "", {
          timeoutMs: timeoutSheypoor,
          expectedAdId: cand.code,
          expectedTitle: cand.title,
          fallbackListing: cand,
          sheypoorCookie,
        });
      } catch (e) {
        pushError(`شیپور ${cand.code}: خطای جزئیات: ${errMsg(e)}`);
        continue;
      }
      if (detail.status === "not_found") continue; // deleted ad
      const detailParsed = detail.status === "ok" && Boolean(detail.row);
      if (!detailParsed) {
        pushError(`شیپور ${cand.code}: جزئیات آگهی قابل تحلیل نبود: ${detail.error || detail.status || "پاسخ نامعتبر"}`);
      }
      const row: LeadRow = detail.row || cand;
      let phones: string[] = [];
      let phoneStatus = "not_available";
      if (detail.phones?.length) {
        phones = detail.phones;
        phoneStatus = "ok";
      } else if (extensionAssist && !state.cancel) {
        // Browser-assisted Sheypoor retrieval: the relayed session may be
        // absent (never logged in / old extension) or the detail came back
        // masked-only. The same page fetched from THIS browser with the
        // visitor's own session is the one that actually shows the number.
        const taskId = createContactTask(manifest.id, "sheypoor", row.code || cand.code, {
          link: row.link || cand.link || "",
        });
        const bRes = await waitForContactResult(manifest.id, taskId);
        if (bRes?.phones?.length) {
          phones = bRes.phones;
          phoneStatus = "ok";
        } else if (row.phoneMasked && /[*xX•]/.test(String(row.phoneMasked))) {
          phoneStatus = "masked";
        } else if (bRes?.reason) {
          phoneStatus = bRes.reason;
        }
      } else if (!detailParsed) {
        phoneStatus = "detail_error";
      } else if (row.phoneMasked && /[*xX•]/.test(String(row.phoneMasked))) {
        phoneStatus = "masked";
      }
      let imageFiles: string[] = [];
      if (input.includeImages && detail.images?.length) {
        try {
          imageFiles = await deps.saveAdImages({
            urls: detail.images,
            source: "sheypoor",
            code: row.code,
            dayDir: absDir,
            delayMs: Math.min(400, input.delayMs),
          });
        } catch (e) {
          pushError(`شیپور ${row.code}: خطای ذخیره عکس: ${errMsg(e)}`);
        }
      }
      result.imagesSaved += imageFiles.length;

      appendRow({
        ...row,
        priceAmount: row.priceAmount ?? priceToNumber(row.priceText as string) ?? null,
        phones,
        phoneStatus,
        imageFiles,
        images: detail.images || [],
      });
      result.perSource.sheypoor++;
      await touch({ processed: i, imagesSaved: result.imagesSaved });
    }
  }

  // No more browser-assist tasks are expected once both source phases end.
  contactTasksByRun.delete(manifest.id);
  browserAssistAlive.delete(manifest.id);

  if (state.cancel && !result.stopped) result.stopped = true;

  // ── Excel + finalize ──
  await setPhase("excel");
  result.leads = rows.length;
  result.phonesOk = rows.filter((r) => r.phones?.length).length;
  if (rows.length > 0) {
    const xlsxName =
      sanitizeForFile(`leads-${input.source}-${input.city}-${input.category}`) + `-${deps.tehranStamp()}.xlsx`;
    try {
      await deps.writeLeadsXlsx(path.join(absDir, xlsxName), rows);
      manifest.excelFile = xlsxName;
    } catch (e) {
      pushError(`ساخت اکسل ناموفق بود: ${errMsg(e)}`);
    }
  } else if (!result.stopped) {
    pushError("هیچ آگهی بازیابی نشد. ترکیب شهر/دسته را بررسی کنید یا بعداً تلاش کنید.");
  }

  manifest.result = result;
  manifest.progress = {
    phase: "done",
    collected: manifest.progress.collected,
    processed: rows.length,
    total: manifest.progress.total,
    imagesSaved: result.imagesSaved,
  };
  manifest.finishedAt = new Date().toISOString();
  manifest.updatedAt = manifest.finishedAt;
  // empty-but-clean runs (nothing found, no hard error) are still "done";
  // "failed" is reserved for hard failures (no rows AND errors present).
  if (rows.length === 0 && result.errors.length > 0 && !result.stopped) {
    manifest.status = "failed";
    manifest.error = result.errors[0] ?? "اجرای ناتمام";
  } else if (!result.stopped) {
    manifest.status = "done";
  } else {
    manifest.status = "stopped";
  }
  await writeManifest(manifest);
  void auditSafe(`lead-crawler.run.${manifest.status}`, manifest.id, {
    leads: result.leads,
    phonesOk: result.phonesOk,
    imagesSaved: result.imagesSaved,
    stopped: result.stopped,
    blocked: result.blocked,
  });
}

// ─────────────────────────── panel config ───────────────────────────

export function panelConfig() {
  return {
    categories: KNOWN_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] || c })),
    sheypoorAliases: SHEYPOOR_CATEGORY_ALIASES,
    defaults: DEFAULTS,
    limits: LIMITS,
    phaseFa: PHASE_FA,
    note: "نرخ درخواست‌ها محدود شده و هیچ مکانیزم دورزدن کپچا/احراز هویت وجود ندارد.",
  };
}
