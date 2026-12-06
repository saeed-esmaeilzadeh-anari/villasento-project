import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/server/audit";
import { ApiError, forbidden } from "@/server/http";
import { getSetting, getSettingNumber, setSetting } from "@/server/settings";
import type { SafeUser } from "@/server/session";
import { siteUrl } from "@/lib/seoJson";
import { auditUrls, discoverSiteUrls } from "./crawler.ts";
import { getCoverageStats, markBatchChecked, refreshUrlInventory, selectAuditBatch } from "./coverage.ts";
import { applySafeFixes, proposeFixesForFindings } from "./fixes.ts";
import { isSeoAiEnhancementAvailable } from "./ai.ts";
import { tehranDayKey } from "./schedule.ts";
import { createSeoFindingFingerprint } from "./fingerprint.ts";
import { scoreSeoPriority } from "./scoring.ts";
import { getSchedulerStatus } from "./scheduler.ts";

const ACTIVE_RUN_KEY = "SEO_AUTOPILOT_ACTIVE";
const STALE_RUN_AFTER_MS = 45 * 60 * 1000;

type Trigger = "MANUAL" | "CRON" | "SCHEDULED";
type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;

function adminOnly(user: Pick<SafeUser, "role">): void {
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    throw forbidden("دسترسی دستیار سئو فقط برای مدیران مجاز است");
  }
}

function siteOrigin(): string {
  return new URL(siteUrl("/")).origin;
}

function dailyKey(date: Date): string {
  return "daily:" + date.toISOString().slice(0, 10);
}

function scheduledKey(date: Date): string {
  // Tehran-day idempotency for the internal scheduler (independent from the
  // legacy UTC `daily:` Cron key).
  return "scheduled:" + tehranDayKey(date);
}

function priorityFor(ruleId: string, severity: string, url: string) {
  const impactBySeverity: Record<string, number> = {
    CRITICAL: 30,
    HIGH: 25,
    MEDIUM: 16,
    LOW: 8,
  };
  const sensitiveRule =
    ruleId.startsWith("canonical.") ||
    ruleId.startsWith("indexability.") ||
    ruleId.startsWith("http.");
  const businessFit = url.includes("/property/") || url.includes("/stay/") ? 13 : 9;

  return scoreSeoPriority({
    impact: impactBySeverity[severity] ?? 10,
    confidence: 23, // deterministic DOM/HTTP evidence, not an AI guess
    coverage: 4, // one directly observed URL; coverage can grow with aggregation
    businessFit,
    remediationEase: sensitiveRule ? 3 : 7,
    riskPenalty: sensitiveRule ? 8 : 0,
  });
}

type ExistingRun = {
  id: string;
  status: string;
  activeKey: string | null;
  lockToken: string;
  startedAt: Date;
  completedAt: Date | null;
  idempotencyKey: string;
};

type ClaimResult =
  | { kind: "CLAIMED"; runId: string; lockToken: string }
  | { kind: "COMPLETED"; run: ExistingRun }
  | { kind: "RUNNING"; run: ExistingRun };

async function claimRun(args: {
  idempotencyKey: string;
  trigger: Trigger;
  origin: string;
  now: Date;
}): Promise<ClaimResult> {
  const staleBefore = new Date(args.now.getTime() - STALE_RUN_AFTER_MS);
  let existing = (await db.seoAuditRun.findUnique({
    where: { idempotencyKey: args.idempotencyKey },
  })) as ExistingRun | null;

  if (existing?.status === "COMPLETED") {
    return { kind: "COMPLETED", run: existing };
  }

  if (existing?.status === "RUNNING") {
    if (existing.startedAt >= staleBefore) {
      return { kind: "RUNNING", run: existing };
    }

    // Expire only the exact lease observed. A concurrent worker that has
    // already renewed/finished the row will make this compare-and-swap fail.
    const released = await db.seoAuditRun.updateMany({
      where: {
        id: existing.id,
        status: "RUNNING",
        activeKey: ACTIVE_RUN_KEY,
        lockToken: existing.lockToken,
        startedAt: existing.startedAt,
      },
      data: {
        status: "FAILED",
        activeKey: null,
        completedAt: args.now,
        errorMessage: "اجرای قبلی بیش از ۴۵ دقیقه بدون تمدید قفل باقی مانده بود.",
      },
    });
    if (released.count === 0) {
      const current = await db.seoAuditRun.findUnique({ where: { id: existing.id } });
      if (current?.status === "COMPLETED") return { kind: "COMPLETED", run: current as ExistingRun };
      return { kind: "RUNNING", run: (current ?? existing) as ExistingRun };
    }
    existing = (await db.seoAuditRun.findUnique({
      where: { idempotencyKey: args.idempotencyKey },
    })) as ExistingRun | null;
  }

  if (existing) {
    const lockToken = randomUUID();
    const claimed = await db.seoAuditRun.updateMany({
      where: {
        id: existing.id,
        status: existing.status,
        activeKey: null,
        lockToken: existing.lockToken,
      },
      data: {
        trigger: args.trigger,
        siteOrigin: args.origin,
        status: "RUNNING",
        activeKey: ACTIVE_RUN_KEY,
        lockToken,
        startedAt: args.now,
        completedAt: null,
        discoveredUrlCount: 0,
        fetchedPageCount: 0,
        findingCount: 0,
        errorCount: 0,
        summaryJson: "{}",
        errorMessage: null,
      },
    });

    if (claimed.count === 1) {
      return { kind: "CLAIMED", runId: existing.id, lockToken };
    }
    const current = await db.seoAuditRun.findUnique({
      where: { idempotencyKey: args.idempotencyKey },
    });
    if (current?.status === "COMPLETED") return { kind: "COMPLETED", run: current as ExistingRun };
    return { kind: "RUNNING", run: (current ?? existing) as ExistingRun };
  }

  // Global single-run lock. A stale record can be released only by its exact
  // token/start time; SQLite's unique activeKey index is the final arbiter
  // when two manual/Cron requests arrive at the same time.
  const active = (await db.seoAuditRun.findUnique({
    where: { activeKey: ACTIVE_RUN_KEY },
  })) as ExistingRun | null;

  if (active) {
    if (active.status === "RUNNING" && active.startedAt >= staleBefore) {
      return { kind: "RUNNING", run: active };
    }
    await db.seoAuditRun.updateMany({
      where: {
        id: active.id,
        activeKey: ACTIVE_RUN_KEY,
        lockToken: active.lockToken,
        startedAt: active.startedAt,
      },
      data: {
        status: active.status === "COMPLETED" ? "COMPLETED" : "FAILED",
        activeKey: null,
        completedAt: active.completedAt ?? args.now,
        errorMessage: active.status === "COMPLETED"
          ? undefined
          : "قفل اجرای قبلی منقضی شد و آزاد شد.",
      },
    });
  }

  const lockToken = randomUUID();
  try {
    const run = await db.seoAuditRun.create({
      data: {
        idempotencyKey: args.idempotencyKey,
        trigger: args.trigger,
        status: "RUNNING",
        siteOrigin: args.origin,
        lockToken,
        activeKey: ACTIVE_RUN_KEY,
        startedAt: args.now,
      },
    });
    return { kind: "CLAIMED", runId: run.id, lockToken };
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code !== "P2002") throw error;

    const [sameKey, currentActive] = await Promise.all([
      db.seoAuditRun.findUnique({ where: { idempotencyKey: args.idempotencyKey } }),
      db.seoAuditRun.findUnique({ where: { activeKey: ACTIVE_RUN_KEY } }),
    ]);
    if (sameKey?.status === "COMPLETED") return { kind: "COMPLETED", run: sameKey as ExistingRun };
    const current = currentActive ?? sameKey;
    if (current) return { kind: "RUNNING", run: current as ExistingRun };
    throw error;
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "{}";
  }
}

const HEALTH_WEIGHTS: Record<string, number> = { CRITICAL: 15, HIGH: 8, MEDIUM: 3, LOW: 1 };

function healthFromOpenFindings(bySeverity: Record<string, number>) {
  const weighted =
    (bySeverity.CRITICAL ?? 0) * HEALTH_WEIGHTS.CRITICAL +
    (bySeverity.HIGH ?? 0) * HEALTH_WEIGHTS.HIGH +
    (bySeverity.MEDIUM ?? 0) * HEALTH_WEIGHTS.MEDIUM +
    (bySeverity.LOW ?? 0) * HEALTH_WEIGHTS.LOW;
  const score = Math.max(0, Math.min(100, 100 - weighted));
  const label = score >= 80 ? "وضعیت خوب" : score >= 60 ? "نیاز به بهبود" : score >= 40 ? "وضعیت ضعیف" : "وضعیت بحرانی";
  const explanation =
    `سلامت فنی داخلی بر مبنای یافته‌های باز: ${bySeverity.CRITICAL ?? 0} بحرانی، ${bySeverity.HIGH ?? 0} زیاد، ` +
    `${bySeverity.MEDIUM ?? 0} متوسط، ${bySeverity.LOW ?? 0} کم؛ امتیاز داخلی ${score}/100. ` +
    "این امتیاز اولویت‌بندی کارهای داخلی است و رتبه یا امتیاز رسمی Google نیست.";
  return { score, label, explanation, bySeverity };
}

export async function getSeoAutopilotDashboard(user: SafeUser) {
  adminOnly(user);
  const [
    enabled,
    autoFix,
    maxUrlsValue,
    cronExpression,
    latestRun,
    recentRuns,
    findings,
    openCount,
    dismissedCount,
    fixedCount,
    severityGroups,
    scheduler,
    coverage,
    fixPendingReview,
    fixAutoSafePending,
    fixVerified,
    fixFailed,
    fixRolledBack,
    recentFixes,
  ] = await Promise.all([
    getSetting("seoAutopilot.enabled"),
    getSetting("seoAutopilot.autoFix"),
    getSettingNumber("seoAutopilot.maxUrls", 100),
    getSetting("seoAutopilot.cronExpression"),
    db.seoAuditRun.findFirst({ orderBy: { startedAt: "desc" } }),
    db.seoAuditRun.findMany({ orderBy: { startedAt: "desc" }, take: 10 }),
    db.seoFinding.findMany({
      where: { status: "OPEN" },
      orderBy: [{ priorityScore: "desc" }, { lastSeenAt: "desc" }],
      take: 100,
    }),
    db.seoFinding.count({ where: { status: "OPEN" } }),
    db.seoFinding.count({ where: { status: "DISMISSED" } }),
    db.seoFinding.count({ where: { status: "FIXED" } }),
    db.seoFinding.groupBy({ by: ["severity"], where: { status: "OPEN" }, _count: { _all: true } }),
    getSchedulerStatus(),
    getCoverageStats(),
    db.seoFix.count({ where: { status: "PROPOSED", kind: "NEEDS_REVIEW" } }),
    db.seoFix.count({ where: { status: "PROPOSED", kind: "AUTO_SAFE" } }),
    db.seoFix.count({ where: { status: "VERIFIED" } }),
    db.seoFix.count({ where: { status: "FAILED" } }),
    db.seoFix.count({ where: { status: "ROLLED_BACK" } }),
    db.seoFix.findMany({ orderBy: { createdAt: "desc" }, take: 12 }),
  ]);

  const bySeverity: Record<string, number> = {};
  for (const group of severityGroups) bySeverity[group.severity] = group._count._all;

  return {
    enabled: enabled !== "false",
    autoFix: autoFix !== "false",
    maxUrls: Math.min(500, Math.max(10, Math.round(maxUrlsValue))),
    cronExpression: cronExpression || "15 3 * * *",
    cronSecretConfigured: Boolean(process.env.SEO_AUTOPILOT_CRON_SECRET && process.env.SEO_AUTOPILOT_CRON_SECRET.length >= 32),
    siteOrigin: siteOrigin(),
    latestRun,
    recentRuns,
    findings,
    counts: { open: openCount, dismissed: dismissedCount, fixed: fixedCount },
    health: healthFromOpenFindings(bySeverity),
    scheduler,
    coverage,
    fixes: {
      pendingReview: fixPendingReview,
      autoSafePending: fixAutoSafePending,
      verified: fixVerified,
      failed: fixFailed,
      rolledBack: fixRolledBack,
      recent: recentFixes,
    },
    dataSources: {
      technicalCrawler: true,
      searchConsole: false,
      analytics4: false,
      pageSpeed: false,
      aiEnhancement: isSeoAiEnhancementAvailable(),
    },
  };
}

export async function updateSeoAutopilotSettings(
  user: SafeUser,
  input: { enabled?: boolean; maxUrls?: number; autoFix?: boolean },
) {
  adminOnly(user);
  const changed: Record<string, string> = {};
  if (input.enabled !== undefined) {
    changed["seoAutopilot.enabled"] = String(input.enabled);
    await setSetting("seoAutopilot.enabled", String(input.enabled));
  }
  if (input.autoFix !== undefined) {
    changed["seoAutopilot.autoFix"] = String(input.autoFix);
    await setSetting("seoAutopilot.autoFix", String(input.autoFix));
  }
  if (input.maxUrls !== undefined) {
    if (!Number.isInteger(input.maxUrls) || input.maxUrls < 10 || input.maxUrls > 500) {
      throw new ApiError(400, "حد صفحات بررسی باید عدد صحیح بین ۱۰ تا ۵۰۰ باشد");
    }
    changed["seoAutopilot.maxUrls"] = String(input.maxUrls);
    await setSetting("seoAutopilot.maxUrls", String(input.maxUrls));
  }
  if (Object.keys(changed).length) {
    await audit({
      actorId: user.id,
      action: "SEO_AUTOPILOT_SETTINGS",
      entity: "SeoAutopilot",
      meta: changed,
    });
  }
  return getSeoAutopilotDashboard(user);
}

export async function setSeoFindingStatus(
  user: SafeUser,
  findingId: string,
  status: "OPEN" | "DISMISSED",
) {
  adminOnly(user);
  const finding = await db.seoFinding.findUnique({ where: { id: findingId } });
  if (!finding) throw new ApiError(404, "یافته سئو پیدا نشد");
  const updated = await db.seoFinding.update({
    where: { id: findingId },
    data: {
      status,
      resolvedAt: status === "OPEN" ? null : finding.resolvedAt,
    },
  });
  await audit({
    actorId: user.id,
    action: status === "DISMISSED" ? "SEO_FINDING_DISMISSED" : "SEO_FINDING_REOPENED",
    entity: "SeoFinding",
    entityId: findingId,
    meta: { fingerprint: finding.fingerprint, ruleId: finding.ruleId },
  });
  return updated;
}

export async function runSeoAutopilot(options: {
  trigger: Trigger;
  actorId?: string | null;
  now?: Date;
  fetcher?: Fetcher;
}) {
  const enabled = await getSetting("seoAutopilot.enabled");
  // Auto-activated by default: only an explicit administrator pause blocks runs.
  if (enabled === "false") {
    throw new ApiError(409, "دستیار سئو موقتاً توسط مدیر متوقف شده است؛ از داشبورد ادامه دهید.");
  }

  const now = options.now ?? new Date();
  const origin = siteOrigin();
  const idempotencyKey = options.trigger === "CRON"
    ? dailyKey(now)
    : options.trigger === "SCHEDULED"
      ? scheduledKey(now)
      : "manual:" + randomUUID();

  const claim = await claimRun({
    idempotencyKey,
    trigger: options.trigger,
    origin,
    now,
  });

  if (claim.kind === "COMPLETED") {
    return { skipped: true, reason: "ALREADY_COMPLETED", run: claim.run };
  }
  if (claim.kind === "RUNNING") {
    return { skipped: true, reason: "ANOTHER_RUN_IS_ACTIVE", run: claim.run };
  }

  const maxUrls = Math.min(
    500,
    Math.max(10, Math.round(await getSettingNumber("seoAutopilot.maxUrls", 100))),
  );

  try {
    // 1) Refresh the persistent URL inventory from the sitemap tree (bounded).
    const discovery = await discoverSiteUrls(origin, {
      maxUrls: 1000,
      maxSitemaps: 10,
      timeoutMs: 10_000,
      maxSitemapBytes: 2_000_000,
      fetcher: options.fetcher,
    });
    const inventory = await refreshUrlInventory(origin, discovery.urls, {
      runId: claim.runId,
      now,
    });

    // 2) Fair rotating batch — never-checked URLs first, then oldest-checked,
    //    important landing/listing pages boosted. Eventually covers all URLs.
    const batch = await selectAuditBatch(maxUrls);

    // 3) Audit the batch with bounded concurrency (never a full-site crawl).
    const scan = await auditUrls(origin, batch.map((row) => row.url), {
      concurrency: 3,
      timeoutMs: 10_000,
      maxHtmlBytes: 1_000_000,
      fetcher: options.fetcher,
    });
    const findings = scan.pages.flatMap((page) => page.audit.findings);

    const lease = await db.seoAuditRun.findFirst({
      where: { id: claim.runId, lockToken: claim.lockToken, status: "RUNNING", activeKey: ACTIVE_RUN_KEY },
      select: { id: true },
    });
    if (!lease) {
      return { skipped: true, reason: "LEASE_EXPIRED", runId: claim.runId };
    }

    // 4) Rotation bookkeeping for every URL attempted in this batch.
    await markBatchChecked(
      batch.map((row) => {
        const page = scan.pages.find((candidate) => candidate.url === row.url);
        if (page) {
          return {
            url: row.url,
            status: page.status,
            severities: [...new Set(page.audit.findings.map((finding) => finding.severity))],
            failed: false,
          };
        }
        return { url: row.url, status: null, severities: [], failed: true };
      }),
      { runId: claim.runId, now },
    );

    const severityCounts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    // Findings are persisted one-by-one (idempotent upserts) instead of one
    // giant transaction: a full-batch transaction would hold SQLite's write
    // lock for too long and starve concurrent website writes on cPanel.
    for (const finding of findings) {
      const fingerprint = createSeoFindingFingerprint(finding.ruleId, finding.url);
      const priority = priorityFor(finding.ruleId, finding.severity, finding.url);
      const previous = await db.seoFinding.findUnique({
        where: { fingerprint },
        select: { status: true },
      });
      const status = previous?.status === "DISMISSED" ? "DISMISSED" : "OPEN";
      await db.seoFinding.upsert({
        where: { fingerprint },
        create: {
          fingerprint,
          ruleId: finding.ruleId,
          severity: finding.severity,
          title: finding.title,
          description: finding.description,
          recommendation: finding.recommendation,
          url: finding.url,
          evidenceJson: safeJson(finding.evidence),
          status: "OPEN",
          priorityScore: priority.score,
          priorityExplanation: priority.explanation,
          firstSeenAt: now,
          lastSeenAt: now,
          lastRunId: claim.runId,
        },
        update: {
          ruleId: finding.ruleId,
          severity: finding.severity,
          title: finding.title,
          description: finding.description,
          recommendation: finding.recommendation,
          url: finding.url,
          evidenceJson: safeJson(finding.evidence),
          status,
          priorityScore: priority.score,
          priorityExplanation: priority.explanation,
          lastSeenAt: now,
          resolvedAt: null,
          lastRunId: claim.runId,
        },
      });
      if (finding.severity in severityCounts) {
        severityCounts[finding.severity as keyof typeof severityCounts] += 1;
      }
    }

    // Reconciliation: a cleanly fetched 200 page whose previous open findings
    // no longer appear is genuinely FIXED (verified by evidence, not by time).
    // Fetch failures never close findings. Each page is handled separately to
    // keep individual write windows short.
    for (const page of scan.pages) {
      if (page.status !== 200) continue;
      const freshRules = new Set(page.audit.findings.map((finding) => finding.ruleId));
      const staleOpen = await db.seoFinding.findMany({
        where: { url: page.url, status: "OPEN" },
        select: { id: true, ruleId: true },
      });
      for (const item of staleOpen) {
        if (!freshRules.has(item.ruleId)) {
          await db.seoFinding.update({
            where: { id: item.id },
            data: { status: "FIXED", resolvedAt: now, lastRunId: claim.runId },
          });
        }
      }
    }

    // 6) Fix engine: dedupe-keyed proposals for every finding, then bounded
    //    automatic application of AUTO_SAFE fixes with backup/verify/rollback.
    let proposals = { proposed: 0, refreshed: 0, skippedForbidden: 0, aiEnhanced: 0 };
    let autoFixes = { attempted: 0, applied: 0, verified: 0, rolledBack: 0, failed: 0 };
    try {
      proposals = await proposeFixesForFindings(findings, { runId: claim.runId, now });
      autoFixes = await applySafeFixes({
        runId: claim.runId,
        now,
        siteOrigin: origin,
        fetcher: options.fetcher,
      });
    } catch (fixError) {
      // Fix-engine problems must never fail the audit run itself.
      console.error(
        "[SEO_AUTOPILOT_FIXES]",
        fixError instanceof Error ? fixError.message : fixError,
      );
    }

    // 7) Coverage snapshot + completion under the same lease.
    const coverage = await getCoverageStats();
    const allErrors = [...discovery.errors, ...scan.errors];
    const summary = {
      source: "TECHNICAL_CRAWLER",
      discoveredUrlCount: discovery.urls.length,
      fetchedPageCount: scan.pages.length,
      findingCount: findings.length,
      severityCounts,
      inventoryTotal: inventory.total,
      batchSize: batch.length,
      coverage,
      fixes: {
        proposed: proposals.proposed,
        refreshed: proposals.refreshed,
        skippedForbidden: proposals.skippedForbidden,
        aiEnhanced: proposals.aiEnhanced,
        autoApplied: autoFixes.applied,
        verified: autoFixes.verified,
        rolledBack: autoFixes.rolledBack,
        failed: autoFixes.failed,
      },
      errors: allErrors.slice(0, 30),
      truncatedErrorCount: Math.max(0, allErrors.length - 30),
    };

    const updatedRun = await db.seoAuditRun.updateMany({
      where: {
        id: claim.runId,
        lockToken: claim.lockToken,
        status: "RUNNING",
        activeKey: ACTIVE_RUN_KEY,
      },
      data: {
        status: "COMPLETED",
        activeKey: null,
        completedAt: new Date(),
        discoveredUrlCount: discovery.urls.length,
        fetchedPageCount: scan.pages.length,
        findingCount: findings.length,
        errorCount: allErrors.length,
        summaryJson: safeJson(summary),
        errorMessage: allErrors.length ? "برخی صفحات یا Sitemapها قابل دریافت نبودند." : null,
      },
    });
    if (updatedRun.count !== 1) {
      throw new Error("SEO Autopilot run lease expired before completion");
    }

    await audit({
      actorId: options.actorId ?? null,
      action: "SEO_AUTOPILOT_RUN",
      entity: "SeoAuditRun",
      entityId: claim.runId,
      meta: {
        trigger: options.trigger,
        discoveredUrlCount: discovery.urls.length,
        fetchedPageCount: scan.pages.length,
        findingCount: findings.length,
        errorCount: allErrors.length,
        fixProposed: proposals.proposed,
        fixAutoApplied: autoFixes.applied,
      },
    });

    const run = await db.seoAuditRun.findUnique({ where: { id: claim.runId } });
    return { skipped: false, run, summary: JSON.parse(run?.summaryJson ?? "{}") as Record<string, unknown> };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
    await db.seoAuditRun.updateMany({
      where: {
        id: claim.runId,
        lockToken: claim.lockToken,
        status: "RUNNING",
        activeKey: ACTIVE_RUN_KEY,
      },
      data: {
        status: "FAILED",
        activeKey: null,
        completedAt: new Date(),
        errorMessage: message,
      },
    });
    await audit({
      actorId: options.actorId ?? null,
      action: "SEO_AUTOPILOT_RUN_FAILED",
      entity: "SeoAuditRun",
      entityId: claim.runId,
      meta: { trigger: options.trigger, message },
    });
    throw error;
  }
}

/**
 * Manual dashboard entry point. The internal Cron route intentionally uses
 * runSeoAutopilot directly after validating its independent shared secret.
 */
export async function runSeoAutopilotForAdmin(
  user: SafeUser,
  options: { trigger: "MANUAL"; actorId?: string | null },
) {
  adminOnly(user);
  return runSeoAutopilot(options);
}
