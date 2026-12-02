import { db } from "@/lib/db";
import { badRequest, notFound, forbidden } from "./guard";
import type { SafeUser } from "./guard";
import { faNum, money } from "@/lib/fa";

/**
 * وفاداری و ارجاع (فاز ۵) — نسخهٔ صادقانه و idempotent:
 *  - هر کاربر یک کد معرفی یکتا دارد.
 *  - ثبت‌نام با کد معرفی، معرف را برای همیشه به حساب کاربر جدید می‌بندد.
 *  - اولین رزرو «تکمیل‌شده» کاربر معرفی‌شده → اعتبار به معرف (فقط یک‌بار، با ledger).
 *  - هیچ اعتباری از هوا ساخته نمی‌شود؛ هر تغییر در ReferralLedger ثبت می‌شود.
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // بدون کاراکترهای گیج‌کننده
const CODE_LEN = 8;

function randomCode(): string {
  let out = "";
  for (let i = 0; i < CODE_LEN; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

export async function getOrCreateReferral(userId: string) {
  let account = await db.referralAccount.findUnique({ where: { userId } });
  if (account) return account;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.referralAccount.create({ data: { userId, code: randomCode() } });
    } catch (e) {
      // P2002 = code collision → retry with a new code
      if (
        typeof e === "object" && e !== null && "code" in e &&
        (e as { code?: string }).code === "P2002"
      ) continue;
      throw e;
    }
  }
  throw badRequest("ساخت کد معرفی ناموفق بود؛ دوباره تلاش کنید");
}

export type LoyaltyT = {
  code: string;
  balance: number;
  referredCount: number;
  earnedTotal: number;
  ledger: { id: string; amount: number; kind: string; note: string | null; createdAt: string }[];
};

export async function myLoyalty(user: SafeUser): Promise<LoyaltyT> {
  const account = await getOrCreateReferral(user.id);
  const [ledger, referredCount, earned] = await Promise.all([
    db.referralLedger.findMany({ where: { accountId: account.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.referralAccount.count({ where: { referredById: account.id } }),
    db.referralLedger.aggregate({ _sum: { amount: true }, where: { accountId: account.id, kind: "EARN" } }),
  ]);
  return {
    code: account.code,
    balance: account.creditBalance,
    referredCount,
    earnedTotal: earned._sum.amount ?? 0,
    ledger: ledger.map((l) => ({
      id: l.id, amount: l.amount, kind: l.kind, note: l.note,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}

/** Called from the register flow when a signup includes a referral code. */
export async function applyReferralOnSignup(newUserId: string, refCode: string) {
  const code = refCode.trim().toUpperCase();
  if (!code) return { ok: false };
  await getOrCreateReferral(newUserId); // ensure the newcomer has their own code too
  const referrer = await db.referralAccount.findUnique({ where: { code } });
  if (!referrer || referrer.userId === newUserId) return { ok: false };
  const me = await db.referralAccount.findUnique({ where: { userId: newUserId } });
  if (!me || me.referredById) return { ok: false }; // already attributed
  await db.referralAccount.update({ where: { id: me.id }, data: { referredById: referrer.id } });
  await db.referralLedger.create({
    data: { accountId: referrer.id, amount: 0, kind: "NOTE", sourceRef: newUserId, note: "کاربر جدید با کد شما ثبت‌نام کرد" },
  }).catch(() => {});
  await db.notification.create({
    data: {
      userId: referrer.userId, type: "LOYALTY",
      title: "یک کاربر با کد معرفی شما عضو شد",
      body: "با تکمیل نخستین رزرو این کاربر، اعتبار معرفی به حساب شما اضافه می‌شود.",
      link: "/account/hunter",
    },
  }).catch(() => {});
  return { ok: true };
}

/**
 * Attribution payout — called when a booking reaches COMPLETED.
 * Only the FIRST completed booking of a referred user earns the credit, and
 * the ledger row (kind=EARN, bookingId) makes it idempotent.
 */
export async function creditReferralOnCompletedBooking(bookingId: string): Promise<void> {
  try {
    const booking = await db.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, userId: true, status: true, code: true },
    });
    if (!booking || booking.status !== "COMPLETED" || !booking.userId) return;
    const account = await db.referralAccount.findUnique({ where: { userId: booking.userId } });
    if (!account?.referredById) return;

    const already = await db.referralLedger.findFirst({
      where: { accountId: account.referredById, kind: "EARN", bookingId: booking.id },
    });
    if (already) return; // idempotent

    // Only the first COMPLETED booking of this referred user pays out.
    const completedCount = await db.booking.count({
      where: { userId: booking.userId, status: "COMPLETED" },
    });
    if (completedCount > 1) return;

    const { getSettingNumber } = await import("../settings");
    const amount = Math.round(await getSettingNumber("loyalty.referralCredit", 100_000));
    if (amount <= 0) return;

    const referrer = await db.referralAccount.findUnique({ where: { id: account.referredById } });
    if (!referrer) return;

    await db.$transaction([
      db.referralLedger.create({
        data: {
          accountId: referrer.id, amount, kind: "EARN",
          bookingId: booking.id, sourceRef: account.id,
          note: `اعتبار معرفی برای نخستین رزرو تکمیل‌شده (${booking.code})`,
        },
      }),
      db.referralAccount.update({ where: { id: referrer.id }, data: { creditBalance: { increment: amount } } }),
    ]);
    await db.notification.create({
      data: {
        userId: referrer.userId, type: "LOYALTY",
        title: "اعتبار معرفی به حساب شما اضافه شد",
        body: `${money(amount)} تومان اعتبار برای نخستین رزرو تکمیل‌شدهٔ کاربر معرفی‌شده شما.`,
        link: "/account/hunter",
      },
    }).catch(() => {});
  } catch {
    // never break the booking lifecycle because of loyalty
  }
}

/** Admin manual adjust (credit or correction) — always ledgered. */
export async function adjustCredits(actor: SafeUser, userId: string, amount: number, note: string) {
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN") throw forbidden();
  if (!Number.isFinite(amount) || amount === 0) throw badRequest("مبلغ نامعتبر است");
  const account = await db.referralAccount.findUnique({ where: { userId } });
  if (!account) throw notFound("حساب وفاداری این کاربر پیدا نشد (اول باید وارد حساب شود)");
  await db.$transaction([
    db.referralLedger.create({
      data: { accountId: account.id, amount: Math.round(amount), kind: "ADJUST", note: note || "تعدیل دستی مدیر" },
    }),
    db.referralAccount.update({ where: { id: account.id }, data: { creditBalance: { increment: Math.round(amount) } } }),
  ]);
  await db.notification.create({
    data: { userId, type: "LOYALTY", title: "اعتبار حساب شما تغییر کرد", body: `${amount > 0 ? "+" : "−"}${faNum(Math.abs(amount))} تومان — ${note || "تعدیل مدیر"}`, link: "/account/hunter" },
  }).catch(() => {});
  return { ok: true };
}

export function loyaltyBalanceLabel(balance: number): string {
  return money(balance);
}
