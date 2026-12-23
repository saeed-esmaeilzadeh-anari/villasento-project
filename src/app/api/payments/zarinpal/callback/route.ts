import { NextResponse } from "next/server";
import { processZarinPalCallback } from "@/server/services/financial";
import { getPaymentCallbackUrl } from "@/server/services/zarinpal";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const authority = url.searchParams.get("Authority") ?? "";
  const status = url.searchParams.get("Status") ?? "";
  const base = new URL(await getPaymentCallbackUrl()).origin;
  try {
    const result = await processZarinPalCallback(authority, status);
    const paymentStatus = result.sandbox
      ? (result.success ? "sandbox-success" : "sandbox-failed")
      : (result.success ? "success" : "failed");
    const target = result.purpose === "WALLET_TOPUP" || result.creditedToWallet
      ? new URL(`/account?tab=wallet&payment=${paymentStatus}`, base)
      : new URL(`/account?tab=bookings&payment=${paymentStatus}`, base);
    target.searchParams.set("transaction", result.paymentId);
    return NextResponse.redirect(target);
  } catch (error) {
    console.error("[ZARINPAL_CALLBACK_ERROR]", error instanceof Error ? error.message : "unknown");
    return NextResponse.redirect(new URL("/account?tab=wallet&payment=verification-error", base));
  }
}
