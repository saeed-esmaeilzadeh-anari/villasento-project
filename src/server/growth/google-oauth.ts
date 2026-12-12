import { createHmac, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import {
  encryptToken,
  decryptToken,
  tokenEncryptionReady,
} from "@/server/bots/crypto";

/**
 * Google OAuth 2.0 client for the AI Growth Engine.
 *
 * One OAuth connection serves BOTH integrations:
 *  - Google Search Console  (scope: webmasters)   — search analytics, sitemaps,
 *    URL inspection. The webmasters scope is required by the URL Inspection
 *    API and sitemap submission; the engine never writes without an explicit
 *    administrator action.
 *  - Google Analytics 4     (scope: analytics.readonly) — real visitor and
 *    funnel reporting through the GA4 Data API.
 *
 * Security rules (task §2/§10):
 *  - Access tokens, client secrets and refresh tokens live ONLY on the server.
 *    Nothing beyond masked display strings and booleans ever reaches the browser.
 *  - Secrets are encrypted at rest with the SAME AES-256-GCM key material and
 *    format as the bots integration (BOT_TOKEN_ENCRYPTION_KEY). When the key
 *    is missing, saving credentials is REFUSED — plaintext is never persisted.
 *  - Env-configured credentials (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET)
 *    take precedence over dashboard-provided ones, so hosts that prefer .env
 *    keep working and hosts that prefer zero-env-config use the dashboard.
 *  - The OAuth "state" parameter is an HMAC-signed, 10-minute, admin-bound
 *    nonce that blocks CSRF and callback forgery.
 */

export const GOOGLE_SCOPE_WEBMASTERS = "https://www.googleapis.com/auth/webmasters";
export const GOOGLE_SCOPE_ANALYTICS_READONLY = "https://www.googleapis.com/auth/analytics.readonly";

export const GOOGLE_OAUTH_SCOPES = [
  GOOGLE_SCOPE_WEBMASTERS,
  GOOGLE_SCOPE_ANALYTICS_READONLY,
] as const;

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

const FETCH_TIMEOUT_MS = 15_000;
const STATE_TTL_SECONDS = 600;

export class GrowthOAuthError extends Error {}

export type ConnectionRow = {
  id: string;
  status: string;
  clientId: string;
  clientSecretEnc: string | null;
  refreshTokenEnc: string | null;
  tokenExpiresAt: Date | null;
  grantedScopes: string;
  siteUrl: string | null;
  sitePermissionLevel: string | null;
  analyticsPropertyId: string | null;
  analyticsPropertyName: string | null;
  lastSyncAt: Date | null;
  lastSyncError: string | null;
  lastSyncErrorAt: Date | null;
};

/** Site origin for the OAuth redirect URI (config-derived, never user input). */
export function configuredSiteOrigin(): string {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "");
  if (!raw || !/^https:\/\/[a-z0-9.-]+$/i.test(raw)) {
    throw new GrowthOAuthError(
      "برای اتصال گوگل، NEXT_PUBLIC_SITE_URL باید یک نشانی https معتبر باشد (مثلاً https://www.vilasento.ir)"
    );
  }
  return raw;
}

export function oauthRedirectUri(): string {
  return `${configuredSiteOrigin()}/api/growth/google/callback`;
}

async function connectionRow(): Promise<ConnectionRow | null> {
  return db.growthGoogleConnection.findUnique({ where: { provider: "GOOGLE" } });
}

function envClientId(): string {
  return (process.env.GOOGLE_OAUTH_CLIENT_ID ?? "").trim();
}

function envClientSecret(): string {
  return (process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "").trim();
}

/** Resolved, usable OAuth client credentials (env first, encrypted DB second). */
async function resolveClientCredentials(): Promise<{
  clientId: string;
  clientSecret: string;
  source: "ENV" | "DASHBOARD";
} | null> {
  const envId = envClientId();
  const envSecret = envClientSecret();
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret, source: "ENV" };

  const row = await connectionRow();
  if (!row?.clientSecretEnc) return null;
  try {
    const secret = decryptToken(row.clientSecretEnc);
    const clientId = row.clientId || envId;
    if (clientId && secret) return { clientId, clientSecret: secret, source: "DASHBOARD" };
  } catch {
    throw new GrowthOAuthError(
      "رمز ذخیره‌شدهٔ گوگل با کلید رمزنگاری فعلی باز نمی‌شود؛ اتصال را دوباره تنظیم کنید"
    );
  }
  return null;
}

export type GoogleCredentialsStatus = {
  encryptionReady: boolean;
  envConfigured: boolean;
  dashboardConfigured: boolean;
  clientIdMasked: string;
};

function maskClientId(clientId: string): string {
  if (!clientId) return "";
  const at = clientId.indexOf("@");
  if (at > 6) return clientId.slice(0, 6) + "…" + clientId.slice(at);
  return clientId.slice(0, Math.min(10, clientId.length)) + "…";
}

/** Honest status for the dashboard — masks, booleans and nothing else. */
export async function googleCredentialsStatus(): Promise<GoogleCredentialsStatus> {
  const row = await connectionRow();
  return {
    encryptionReady: tokenEncryptionReady(),
    envConfigured: Boolean(envClientId() && envClientSecret()),
    dashboardConfigured: Boolean(row?.clientSecretEnc),
    clientIdMasked: row?.clientId ? maskClientId(row.clientId) : maskClientId(envClientId()),
  };
}

/**
 * Save dashboard-provided OAuth client credentials (encrypted) and return the
 * authorize URL. Throws honestly when the encryption key is not configured.
 */
export async function saveGoogleClientCredentials(clientId: string, clientSecret: string): Promise<void> {
  const id = clientId.trim();
  const secret = clientSecret.trim();
  if (!id || !secret) throw new GrowthOAuthError("شناسه و رمز کلاینت گوگل هر دو الزامی است");
  if (!tokenEncryptionReady()) {
    throw new GrowthOAuthError(
      "کلید رمزنگاری (BOT_TOKEN_ENCRYPTION_KEY) تنظیم نشده است؛ ذخیرهٔ رمز گوگل به‌صورت امن ممکن نیست"
    );
  }
  await db.growthGoogleConnection.upsert({
    where: { provider: "GOOGLE" },
    create: { provider: "GOOGLE", clientId: id, clientSecretEnc: encryptToken(secret) },
    update: { clientId: id, clientSecretEnc: encryptToken(secret) },
  });
}

// ── Signed OAuth state (CSRF protection) ────────────────────────────

type StatePayload = { uid: string; exp: number; nonce: string };

function stateSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (!configured || configured.length < 32) {
      throw new GrowthOAuthError("AUTH_SECRET باید در محیط production تنظیم شود");
    }
    return configured;
  }
  return configured || "villasento-local-development-secret-only";
}

function signState(body: string): string {
  return createHmac("sha256", stateSecret()).update(body).digest("base64url");
}

/** Build a signed, admin-bound OAuth state (10-minute TTL). */
export function buildOAuthState(adminUserId: string, now = new Date()): string {
  const payload: StatePayload = {
    uid: adminUserId,
    exp: Math.floor(now.getTime() / 1000) + STATE_TTL_SECONDS,
    nonce: Math.random().toString(36).slice(2, 12),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${signState(body)}`;
}

/** Verify a signed state; returns the admin user id it was issued for. */
export function verifyOAuthState(state: string, now = new Date()): string | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  const expected = signState(body);
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as StatePayload;
    if (payload.exp * 1000 < now.getTime()) return null;
    return payload.uid || null;
  } catch {
    return null;
  }
}

// ── Authorize URL ────────────────────────────

export async function googleAuthorizeUrl(adminUserId: string): Promise<string> {
  const credentials = await resolveClientCredentials();
  if (!credentials) {
    throw new GrowthOAuthError("ابتدا شناسه و رمز کلاینت OAuth گوگل را تنظیم کنید");
  }
  const url = new URL(AUTH_ENDPOINT);
  url.searchParams.set("client_id", credentials.clientId);
  url.searchParams.set("redirect_uri", oauthRedirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_OAUTH_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", buildOAuthState(adminUserId));
  return url.toString();
}

// ── Token exchange / refresh ────────────────────────────

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
};

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok) {
      const detail = json.error_description || json.error || `HTTP ${res.status}`;
      throw new GrowthOAuthError(`تبادل توکن گوگل ناموفق بود: ${detail}`);
    }
    return json;
  } catch (err) {
    if (err instanceof GrowthOAuthError) throw err;
    throw new GrowthOAuthError("ارتباط با سرور گوگل برقرار نشد");
  } finally {
    clearTimeout(timer);
  }
}

/** Persist tokens from an OAuth code exchange or refresh response. */
async function persistTokens(
  tokens: TokenResponse,
  grantedScopes: string
): Promise<void> {
  const expiresIn = Number(tokens.expires_in ?? 3600);
  const tokenExpiresAt = new Date(Date.now() + Math.max(60, expiresIn - 120) * 1000);
  const data: Record<string, unknown> = {
    status: "CONNECTED",
    grantedScopes,
    tokenExpiresAt,
    lastSyncError: null,
    lastSyncErrorAt: null,
  };
  if (tokens.refresh_token) {
    data.refreshTokenEnc = encryptToken(tokens.refresh_token);
  }
  // New token state (fresh consent or refresh) invalidates any cached access
  // token so the next API call always reflects the current connection.
  clearAccessTokenCache();
  await db.growthGoogleConnection.updateMany({
    where: { provider: "GOOGLE" },
    data,
  });
}

/** Exchange an authorization code for tokens and store the refresh token. */
export async function exchangeGoogleCode(code: string): Promise<{ scopes: string[] }> {
  const credentials = await resolveClientCredentials();
  if (!credentials) throw new GrowthOAuthError("تنظیمات OAuth گوگل کامل نیست");
  if (!tokenEncryptionReady()) {
    throw new GrowthOAuthError("کلید رمزنگاری تنظیم نشده است؛ ذخیرهٔ توکن ممکن نیست");
  }
  const body = new URLSearchParams({
    code,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    redirect_uri: oauthRedirectUri(),
    grant_type: "authorization_code",
  });
  const tokens = await tokenRequest(body);
  if (!tokens.access_token || !tokens.refresh_token) {
    throw new GrowthOAuthError(
      "گوگل توکن refresh برنگرداند؛ گزینهٔ access_type=offline باید فعال باشد. دوباره تلاش کنید."
    );
  }
  const scopes = (tokens.scope ?? "").split(" ").filter(Boolean);
  await persistTokens(tokens, scopes.join(" "));
  return { scopes };
}

/** Decrypt the stored refresh token (server-side only). */
async function resolveRefreshToken(): Promise<string> {
  const row = await connectionRow();
  if (!row?.refreshTokenEnc) {
    throw new GrowthOAuthError("اتصال گوگل برقرار نیست؛ ابتدا از پنل مدیریت وارد شوید");
  }
  return decryptToken(row.refreshTokenEnc);
}

// ── Access-token cache (in-memory, single-flight) ────────────────────
//
// Search Console and GA4 calls run in bursts (the dashboard fires several
// API calls inside one Promise.all). Minting a fresh access token for EVERY
// call multiplied token-endpoint round trips and could trip Google's OAuth
// rate limits. A short-lived in-process cache of the ACCESS token — never
// persisted, always derived from the encrypted refresh token — keeps the
// security model unchanged (nothing new at rest) while collapsing a burst
// into a single refresh. Concurrent callers share one in-flight refresh.
type CachedAccessToken = { token: string; expiresAt: number };

let cachedAccessToken: CachedAccessToken | null = null;
let inFlightRefresh: Promise<string> | null = null;

/** Pure cache decision (exported for tests): usable until 30s before expiry. */
export function isAccessTokenUsable(
  cache: CachedAccessToken | null,
  nowMs: number,
  marginMs = 30_000
): boolean {
  return Boolean(cache && cache.expiresAt - marginMs > nowMs);
}

function clearAccessTokenCache(): void {
  cachedAccessToken = null;
  inFlightRefresh = null;
}

/** Test hook — drops the in-memory token state between suites. */
export function resetAccessTokenCacheForTests(): void {
  clearAccessTokenCache();
}

/** A fresh access token, transparently refreshing when expired. */
export async function googleAccessToken(): Promise<string> {
  const now = Date.now();
  const cached = cachedAccessToken;
  if (cached && isAccessTokenUsable(cached, now)) {
    return cached.token;
  }
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = mintAccessTokenFromRefreshToken().finally(() => {
    inFlightRefresh = null;
  });
  return inFlightRefresh;
}

async function mintAccessTokenFromRefreshToken(): Promise<string> {
  const row = await connectionRow();
  if (!row || row.status === "DISCONNECTED") {
    throw new GrowthOAuthError("اتصال گوگل برقرار نیست");
  }
  const credentials = await resolveClientCredentials();
  if (!credentials) throw new GrowthOAuthError("تنظیمات OAuth گوگل کامل نیست");

  const refreshToken = await resolveRefreshToken();
  const tokens = await tokenRequest(
    new URLSearchParams({
      refresh_token: refreshToken,
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: "refresh_token",
    })
  );
  if (!tokens.access_token) {
    clearAccessTokenCache();
    throw new GrowthOAuthError("تمدید توکن گوگل ناموفق بود؛ اتصال را دوباره برقرار کنید");
  }
  const scopes = (tokens.scope ?? "").split(" ").filter(Boolean);
  if (scopes.length) {
    await persistTokens(tokens, scopes.join(" "));
  } else {
    const expiresIn = Number(tokens.expires_in ?? 3600);
    await db.growthGoogleConnection.updateMany({
      where: { provider: "GOOGLE" },
      data: { tokenExpiresAt: new Date(Date.now() + Math.max(60, expiresIn - 120) * 1000) },
    });
  }
  cachedAccessToken = {
    token: tokens.access_token,
    expiresAt: Date.now() + Math.max(60, Number(tokens.expires_in ?? 3600) - 120) * 1000,
  };
  return tokens.access_token;
}

export function hasGrantedScopes(granted: string, required: readonly string[]): boolean {
  const set = new Set(granted.split(/\s+/).filter(Boolean));
  return required.every((scope) => set.has(scope));
}

/** True when GSC read calls can be made (connection + webmasters scope). */
export async function isSearchConsoleReady(): Promise<boolean> {
  const row = await connectionRow();
  if (!row || row.status !== "CONNECTED" || !row.refreshTokenEnc) return false;
  return hasGrantedScopes(row.grantedScopes, [GOOGLE_SCOPE_WEBMASTERS]);
}

/** True when GA4 Data API calls can be made (connection + analytics scope). */
export async function isAnalyticsReady(): Promise<boolean> {
  const row = await connectionRow();
  if (!row || row.status !== "CONNECTED" || !row.refreshTokenEnc) return false;
  return (
    hasGrantedScopes(row.grantedScopes, [GOOGLE_SCOPE_ANALYTICS_READONLY]) &&
    Boolean(row.analyticsPropertyId)
  );
}

/** Disconnect: revoke the refresh token at Google and wipe stored secrets. */
export async function disconnectGoogle(): Promise<void> {
  const row = await connectionRow();
  if (row?.refreshTokenEnc) {
    try {
      const refreshToken = decryptToken(row.refreshTokenEnc);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      await fetch(REVOKE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }),
        signal: controller.signal,
      }).catch(() => null);
      clearTimeout(timer);
    } catch {
      /* the token may already be invalid; local wipe still happens */
    }
  }
  await db.growthGoogleConnection.updateMany({
    where: { provider: "GOOGLE" },
    data: {
      status: "DISCONNECTED",
      refreshTokenEnc: null,
      tokenExpiresAt: null,
      grantedScopes: "",
      siteUrl: null,
      sitePermissionLevel: null,
      analyticsPropertyId: null,
      analyticsPropertyName: null,
    },
  });
  // A disconnected account must never keep serving a cached access token.
  clearAccessTokenCache();
}

/** Record a sync failure honestly on the connection row. */
export async function markConnectionError(message: string): Promise<void> {
  await db.growthGoogleConnection.updateMany({
    where: { provider: "GOOGLE" },
    data: { lastSyncError: message.slice(0, 300), lastSyncErrorAt: new Date() },
  });
}

export async function getGoogleConnection(): Promise<ConnectionRow | null> {
  return connectionRow();
}

/** Masked dashboard view — no secret material ever leaves the server. */
export async function googleConnectionView() {
  const row = await connectionRow();
  const credentials = await googleCredentialsStatus();
  if (!row) {
    return { connected: false, ...credentials, scopesGranted: [] as string[] };
  }
  return {
    connected: row.status === "CONNECTED" && Boolean(row.refreshTokenEnc),
    status: row.status,
    ...credentials,
    scopesGranted: row.grantedScopes.split(/\s+/).filter(Boolean),
    siteUrl: row.siteUrl,
    sitePermissionLevel: row.sitePermissionLevel,
    analyticsPropertyId: row.analyticsPropertyId,
    analyticsPropertyName: row.analyticsPropertyName,
    lastSyncAt: row.lastSyncAt,
    lastSyncError: row.lastSyncError,
    lastSyncErrorAt: row.lastSyncErrorAt,
  };
}
