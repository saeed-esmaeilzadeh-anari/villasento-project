#!/usr/bin/env node
import fs from "node:fs/promises";

function readEnvFile(content) {
  const values = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

async function main() {
  const args = process.argv.slice(2);
  let envFile = "";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--env-file" && args[i + 1]) envFile = args[++i];
    else if (args[i].startsWith("--env-file=")) envFile = args[i].slice("--env-file=".length);
    else throw new Error("Unknown argument: " + args[i]);
  }

  if (envFile) {
    const values = readEnvFile(await fs.readFile(envFile, "utf8"));
    for (const [key, value] of Object.entries(values)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }

  const baseUrl = (process.env.SEO_AUTOPILOT_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/+$/, "");
  const secret = process.env.SEO_AUTOPILOT_CRON_SECRET || "";
  if (!baseUrl) throw new Error("Set SEO_AUTOPILOT_BASE_URL or NEXT_PUBLIC_SITE_URL.");
  if (secret.length < 32) throw new Error("SEO_AUTOPILOT_CRON_SECRET must contain at least 32 characters.");

  const endpoint = new URL("/api/internal/seo-autopilot/run", baseUrl);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: "Bearer " + secret,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(15 * 60 * 1000),
  });

  const text = await response.text();
  let payload;
  try { payload = JSON.parse(text); }
  catch { payload = { message: text.slice(0, 500) }; }

  if (!response.ok && response.status !== 202) {
    throw new Error("SEO Autopilot returned HTTP " + response.status + ": " + (payload.error || payload.message || "request failed"));
  }

  const run = payload.run || {};
  console.log(JSON.stringify({
    ok: true,
    skipped: Boolean(payload.skipped),
    reason: payload.reason || null,
    runId: run.id || payload.runId || null,
    status: run.status || null,
    fetchedPageCount: run.fetchedPageCount ?? null,
    findingCount: run.findingCount ?? null,
    errorCount: run.errorCount ?? null,
  }, null, 2));
}

main().catch((error) => {
  console.error("[SEO_AUTOPILOT_CRON_FAILED]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
