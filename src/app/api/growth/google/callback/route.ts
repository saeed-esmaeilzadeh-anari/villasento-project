import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/server/session";
import { exchangeGoogleCode, verifyOAuthState, configuredSiteOrigin } from "@/server/growth/google-oauth";
import { listSearchConsoleSites } from "@/server/growth/google-api";

/**
 * GET /api/growth/google/callback — OAuth 2.0 redirect endpoint.
 *
 * Flow: the administrator clicks «اتصال گوگل» in the dashboard → Google
 * redirects here with ?code&state → we verify the signed state (admin-bound,
 * 10-minute TTL, CSRF-safe), exchange the code server-side, store the
 * refresh token ENCRYPTED (never in the browser, never in plaintext) and
 * auto-detect the matching Search Console property. The user is redirected
 * back to the admin growth dashboard with a status flag.
 */
export const GET = async (req: Request) => {
  const origin = (() => {
    try {
      return configuredSiteOrigin();
    } catch {
      return new URL(req.url).origin;
    }
  })();
  const backWith = (status: string) =>
    // The admin panel is a hash-routed SPA: /#/admin/growth?google=…
    NextResponse.redirect(`${origin}/#/admin/growth?google=${encodeURIComponent(status)}`);

  const user = await getCurrentUser();
  if (!user || !["ADMIN", "SUPER_ADMIN"].includes(user.role)) {
    return backWith("unauthorized");
  }

  const url = new URL(req.url);
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const error = url.searchParams.get("error");

  if (error) return backWith(`error:${error}`);
  if (!code || !state) return backWith("error:missing_params");

  const stateUid = verifyOAuthState(state);
  if (!stateUid || stateUid !== user.id) {
    return backWith("error:state");
  }

  try {
    const { scopes } = await exchangeGoogleCode(code);

    // Best-effort auto-detection of the Search Console property.
    try {
      const sites = await listSearchConsoleSites();
      const host = origin.replace(/^https:\/\//, "").replace(/^www\./, "").toLowerCase();
      const match =
        sites.find((s) => s.siteUrl.toLowerCase() === `sc-domain:${host}`) ??
        sites.find((s) => s.siteUrl.toLowerCase() === `${origin}/`) ??
        sites.find(
          (s) =>
            /siteOwner|siteFullUser|siteRestrictedUser/.test(s.permissionLevel) &&
            s.siteUrl.toLowerCase().includes(host)
        );
      if (match) {
        await db.growthGoogleConnection.updateMany({
          where: { provider: "GOOGLE" },
          data: { siteUrl: match.siteUrl, sitePermissionLevel: match.permissionLevel },
        });
      }
    } catch {
      /* property selection stays manual when the sites list fails */
    }

    return backWith(`connected:${scopes.length}`);
  } catch {
    return backWith("error:exchange");
  }
};
