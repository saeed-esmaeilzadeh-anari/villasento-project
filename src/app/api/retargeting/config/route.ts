import { NextResponse } from "next/server";
import { handler, ok } from "@/server/http";
import { getRetargetingSettings, publicClientConfig } from "@/lib/retargeting/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/retargeting/config — PUBLIC client configuration for the
 * retargeting client stack. Contains ONLY public identifiers (VAPID public
 * key, Firebase web config, OneSignal app id) and the resolved active
 * provider. Private keys are never included in any response.
 */
export const GET = handler(async (): Promise<NextResponse> => {
  const settings = await getRetargetingSettings();
  const client = publicClientConfig();
  const provider = settings.activePushProvider;
  return ok({
    pushProvider: provider, // null → push fully unavailable, site unaffected
    pushEnabled: settings.pushEnabled && !!provider,
    anonymousPush: settings.anonymousPush,
    vapidPublicKey: provider === "webpush" ? client.webpush.vapidPublicKey : null,
    firebase: provider === "fcm" ? client.fcm : null,
    onesignalAppId: provider === "onesignal" ? client.onesignal.appId : null,
  });
});
