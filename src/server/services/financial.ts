import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { badRequest, forbidden, notFound } from "../http";
import { audit } from "../audit";
import type { SafeUser } from "../session";
import { requestZarinPalPayment, verifyZarinPalPayment, getPaymentCallbackUrl, getZarinPalMode, getZarinPalPaymentUrl } from "./zarinpal";

const CURRENCY = "IRT";
const TOPUP_MIN = () => Number.parseInt(process.env.WALLET_MIN_TOPUP_AMOUNT || "10000", 10);
const TOPUP_MAX = () => Number.parseInt(process.env.WALLET_MAX_TOPUP_AMOUNT || "100000000", 10);
const isAdmin = (role: string) => role === "ADMIN" || role === "SUPER_ADMIN";
const assertMoney = (amount: number) => { if (!Number.isSafeInteger(amount) || amount <= 0) throw badRequest("مبلغ باید عدد صحیح و بزرگ‌تر از صفر باشد"); };
const assertAdmin = (user: SafeUser) => { if (!isAdmin(user.role)) throw forbidden("فقط مدیران سامانه دسترسی دارند"); };

async function ensureWallet(userId: string) {
  return db.wallet.upsert({ where: { userId }, create: { userId, balance: 0, currency: CURRENCY, status: "ACTIVE" }, update: {} });
}

async function credit(tx: Prisma.TransactionClient, input: {
  userId: string; amount: number; type: string; description: string; idempotencyKey: string;
  financialPaymentId?: string; bookingId?: string; createdById?: string; allowInactive?: boolean;
}) {
  assertMoney(input.amount);
  const wallet = await tx.wallet.upsert({ where: { userId: input.userId }, create: { userId: input.userId, balance: 0, currency: CURRENCY, status: "ACTIVE" }, update: {} });
  if (wallet.status !== "ACTIVE" && !input.allowInactive) throw badRequest("کیف پول مقصد فعال نیست");
  const old = await tx.walletTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (old) return old;
  const next = await tx.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: input.amount } } });
  return tx.walletTransaction.create({ data: {
    walletId: wallet.id, userId: input.userId, type: input.type, creditAmount: input.amount, debitAmount: 0,
    balanceBefore: next.balance - input.amount, balanceAfter: next.balance, currency: CURRENCY, status: "POSTED",
    financialPaymentId: input.financialPaymentId, bookingId: input.bookingId, description: input.description,
    idempotencyKey: input.idempotencyKey, createdById: input.createdById,
  }});
}

async function debit(tx: Prisma.TransactionClient, input: {
  userId: string; amount: number; type: string; description: string; idempotencyKey: string;
  financialPaymentId?: string; bookingId?: string; createdById?: string;
}) {
  assertMoney(input.amount);
  const wallet = await tx.wallet.upsert({ where: { userId: input.userId }, create: { userId: input.userId, balance: 0, currency: CURRENCY, status: "ACTIVE" }, update: {} });
  if (wallet.status !== "ACTIVE") throw badRequest("کیف پول شما فعال نیست");
  const old = await tx.walletTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (old) return old;
  const changed = await tx.wallet.updateMany({
    where: { id: wallet.id, status: "ACTIVE", balance: { gte: input.amount } },
    data: { balance: { decrement: input.amount } },
  });
  if (changed.count !== 1) throw badRequest("موجودی کیف پول برای این پرداخت کافی نیست");
  const next = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
  return tx.walletTransaction.create({ data: {
    walletId: wallet.id, userId: input.userId, type: input.type, creditAmount: 0, debitAmount: input.amount,
    balanceBefore: next.balance + input.amount, balanceAfter: next.balance, currency: CURRENCY, status: "POSTED",
    financialPaymentId: input.financialPaymentId, bookingId: input.bookingId, description: input.description,
    idempotencyKey: input.idempotencyKey, createdById: input.createdById,
  }});
}

async function startProviderPayment(input: {
  user: SafeUser; amount: number; purpose: "WALLET_TOPUP" | "BOOKING"; bookingId?: string;
  idempotencyKey: string; description: string;
}) {
  assertMoney(input.amount);
  if (!input.idempotencyKey || input.idempotencyKey.length > 100) throw badRequest("شناسه یکتای درخواست نامعتبر است");
  const mode = getZarinPalMode();
  const gateway = mode === "sandbox" ? "ZARINPAL_SANDBOX" : "ZARINPAL";
  const existing = await db.financialPayment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) {
    if (existing.userId !== input.user.id || existing.amount !== input.amount || existing.purpose !== input.purpose || existing.bookingId !== (input.bookingId ?? null)) throw badRequest("شناسه درخواست قبلاً برای تراکنش دیگری استفاده شده است");
    if (existing.gateway !== gateway) throw badRequest("محیط این درخواست پرداخت با محیط فعلی متفاوت است؛ برای پرداخت جدید دوباره تلاش کنید");
    if (existing.authority && existing.status === "PENDING") {
      return { paymentId: existing.id, authority: existing.authority, redirectUrl: getZarinPalPaymentUrl(existing.authority, mode), amount: existing.amount, idempotent: true, mode };
    }
    if (existing.status === "SUCCESS" || existing.status === "SANDBOX_SUCCESS") {
      return { paymentId: existing.id, authority: existing.authority, redirectUrl: null, amount: existing.amount, idempotent: true, mode };
    }
    throw badRequest("این درخواست قبلاً ثبت شده است؛ سوابق پرداخت را بررسی کنید");
  }
  const payment = await db.financialPayment.create({ data: {
    userId: input.user.id, bookingId: input.bookingId ?? null, amount: input.amount, currency: CURRENCY,
    purpose: input.purpose, status: "PENDING", gateway, idempotencyKey: input.idempotencyKey,
  }});
  try {
    const started = await requestZarinPalPayment({
      amountToman: payment.amount, callbackUrl: getPaymentCallbackUrl(), description: input.description,
      mobile: input.user.phone, email: input.user.email, referrerId: payment.id,
    });
    await db.financialPayment.update({ where: { id: payment.id }, data: { authority: started.authority, providerCode: started.providerCode } });
    await audit({ actorId: input.user.id, action: "FINANCIAL_PAYMENT_START", entity: "FinancialPayment", entityId: payment.id, meta: { amount: payment.amount, purpose: payment.purpose } });
    return { paymentId: payment.id, authority: started.authority, redirectUrl: started.redirectUrl, amount: payment.amount, idempotent: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : "خطای ایجاد پرداخت";
    await db.financialPayment.update({ where: { id: payment.id }, data: { status: "FAILED", failureReason: message.slice(0, 500) } }).catch(() => {});
    throw error;
  }
}

export async function startWalletTopup(user: SafeUser, amount: number, idempotencyKey: string) {
  assertMoney(amount);
  const min = TOPUP_MIN(), max = TOPUP_MAX();
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min) throw new Error("Wallet top-up limits are invalid");
  if (amount < min || amount > max) throw badRequest(`مبلغ شارژ باید بین ${min.toLocaleString("fa-IR")} و ${max.toLocaleString("fa-IR")} تومان باشد`);
  const wallet = await ensureWallet(user.id);
  if (wallet.status !== "ACTIVE") throw badRequest("کیف پول شما فعال نیست و امکان آغاز شارژ جدید وجود ندارد");
  return startProviderPayment({ user, amount, purpose: "WALLET_TOPUP", idempotencyKey, description: `شارژ کیف پول ویلاسنتو برای کاربر ${user.phone}` });
}

export async function startBookingPayment(user: SafeUser, bookingId: string, idempotencyKey: string) {
  const booking = await db.booking.findUnique({ where: { id: bookingId } });
  if (!booking) throw notFound("رزرو یافت نشد");
  if (booking.userId !== user.id) throw forbidden();
  if (booking.status !== "PENDING_PAYMENT") throw badRequest("این رزرو در وضعیت قابل پرداخت نیست");
  if (booking.expiresAt && booking.expiresAt <= new Date()) throw badRequest("مهلت پرداخت رزرو به پایان رسیده است");
  const paid = await db.financialPayment.findFirst({ where: { bookingId, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] } } });
  if (paid) throw badRequest("برای این رزرو قبلاً پرداخت موفق ثبت شده است");
  return startProviderPayment({ user, amount: booking.totalAmount, purpose: "BOOKING", bookingId, idempotencyKey, description: `پرداخت رزرو ${booking.code} در ویلاسنتو` });
}

async function notifyUser(userId: string, title: string, body: string, link = "/account?tab=wallet") {
  try { await db.notification.create({ data: { userId, type: "PAYMENT", title, body, link } }); }
  catch (error) { console.error("[FINANCIAL_NOTIFICATION_FAILED]", error instanceof Error ? error.message : "unknown"); }
}

export async function processZarinPalCallback(authority: string, status: string) {
  if (!authority || authority.length > 128) throw badRequest("شناسه درگاه نامعتبر است");
  const mode = getZarinPalMode();
  const payment = await db.financialPayment.findUnique({ where: { authority }, include: { booking: { include: { property: true } } } });
  if (!payment) throw notFound("تراکنش پرداخت یافت نشد");

  const isSandboxPayment = payment.gateway === "ZARINPAL_SANDBOX" ||
    (payment.gateway === "ZARINPAL" && mode === "sandbox");
  if (payment.gateway !== "ZARINPAL" && payment.gateway !== "ZARINPAL_SANDBOX") {
    throw badRequest("این تراکنش متعلق به درگاه زرین‌پال نیست");
  }
  if (payment.gateway === "ZARINPAL_SANDBOX" && mode !== "sandbox") {
    throw badRequest("تراکنش آزمایشی فقط در محیط Sandbox قابل تأیید است");
  }

  if (payment.status === "SANDBOX_SUCCESS") {
    return { paymentId: payment.id, purpose: payment.purpose, success: true, sandbox: true, creditedToWallet: false, alreadyProcessed: true };
  }
  if (["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"].includes(payment.status)) {
    return { paymentId: payment.id, purpose: payment.purpose, success: true, sandbox: false, creditedToWallet: payment.purpose === "WALLET_TOPUP", alreadyProcessed: true };
  }
  if (payment.status !== "PENDING" && payment.status !== "PROCESSING") {
    return { paymentId: payment.id, purpose: payment.purpose, success: false, sandbox: isSandboxPayment, creditedToWallet: false, alreadyProcessed: true };
  }

  // Callback query parameters are never proof of payment. Always verify against
  // the provider using the stored amount and the payment's recorded environment.
  const verified = await verifyZarinPalPayment(authority, payment.amount, isSandboxPayment ? "sandbox" : "production");
  if (!verified.ok) {
    await db.financialPayment.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "PROCESSING"] } },
      data: { status: "FAILED", providerCode: verified.code, providerMessage: verified.message.slice(0, 300), failureReason: status === "OK" ? "تأیید پرداخت توسط زرین‌پال ناموفق بود" : "زرین‌پال پرداخت را تأیید نکرد (callback status غیرموفق)" },
    });
    return { paymentId: payment.id, purpose: payment.purpose, success: false, sandbox: isSandboxPayment, creditedToWallet: false, alreadyProcessed: false };
  }

  if (isSandboxPayment) {
    const claim = await db.financialPayment.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "PROCESSING"] } },
      data: {
        status: "SANDBOX_SUCCESS",
        refId: verified.refId,
        providerCode: verified.code,
        providerMessage: verified.message.slice(0, 300),
        verifiedAt: new Date(),
      },
    });
    if (claim.count === 1) {
      await audit({
        actorId: payment.userId,
        action: "FINANCIAL_PAYMENT_SANDBOX_SUCCESS",
        entity: "FinancialPayment",
        entityId: payment.id,
        meta: { amount: payment.amount, purpose: payment.purpose, providerCode: verified.code },
      });
    }
    // A verified Sandbox transaction is recorded for testing only. It must not
    // credit a wallet, confirm a booking, release funds, or create a payout.
    return {
      paymentId: payment.id,
      purpose: payment.purpose,
      success: true,
      sandbox: true,
      creditedToWallet: false,
      alreadyProcessed: claim.count !== 1,
    };
  }

  const result = await db.$transaction(async tx => {
    const claim = await tx.financialPayment.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "PROCESSING"] } },
      data: { status: "SUCCESS", refId: verified.refId, providerCode: verified.code, providerMessage: verified.message.slice(0, 300), verifiedAt: new Date() },
    });
    if (claim.count !== 1) return { creditedToWallet: false, duplicate: true, bookingStatus: null as string | null };
    if (payment.purpose === "WALLET_TOPUP") {
      await credit(tx, { userId: payment.userId, amount: payment.amount, type: "DEPOSIT", description: "شارژ کیف پول از طریق زرین‌پال", idempotencyKey: `payment:${payment.id}`, financialPaymentId: payment.id, allowInactive: true });
      return { creditedToWallet: true, duplicate: false, bookingStatus: null };
    }

    const booking = payment.bookingId ? await tx.booking.findUnique({ where: { id: payment.bookingId }, include: { property: true } }) : null;
    if (!booking || booking.status !== "PENDING_PAYMENT" || (booking.expiresAt && booking.expiresAt <= new Date())) {
      await credit(tx, { userId: payment.userId, amount: payment.amount, type: "REFUND", description: "بازگشت پرداخت رزرو منقضی‌شده به کیف پول", idempotencyKey: `expired-booking-payment:${payment.id}`, financialPaymentId: payment.id, bookingId: payment.bookingId ?? undefined, allowInactive: true });
      return { creditedToWallet: true, duplicate: false, bookingStatus: null };
    }
    const next = booking.property.instantBooking ? "CONFIRMED" : "PENDING_APPROVAL";
    await tx.booking.update({ where: { id: booking.id }, data: { status: next } });
    await tx.bookingEvent.create({ data: { bookingId: booking.id, type: "STATUS_CHANGED", fromStatus: "PENDING_PAYMENT", toStatus: next } });
    return { creditedToWallet: false, duplicate: false, bookingStatus: next };
  }, { maxWait: 15000, timeout: 30000 });

  if (!result.duplicate) {
    if (result.creditedToWallet) await notifyUser(payment.userId, "شارژ کیف پول موفق", `مبلغ ${payment.amount.toLocaleString("fa-IR")} تومان به کیف پول شما اضافه شد.`);
    else if (payment.booking) {
      await notifyUser(payment.userId, "پرداخت رزرو موفق", `پرداخت رزرو ${payment.booking.code} ثبت شد.`, "/account?tab=bookings");
      await notifyUser(payment.booking.property.hostId, "پرداخت رزرو جدید", `پرداخت رزرو ${payment.booking.code} با موفقیت انجام شد.`, "/host/stays?tab=bookings");
    }
    await audit({ actorId: payment.userId, action: "FINANCIAL_PAYMENT_SUCCESS", entity: "FinancialPayment", entityId: payment.id, meta: { amount: payment.amount, purpose: payment.purpose, refId: verified.refId, providerCode: verified.code } });
  }
  return { paymentId: payment.id, purpose: payment.purpose, success: true, sandbox: false, creditedToWallet: result.creditedToWallet, alreadyProcessed: result.duplicate };
}

export async function getWalletDashboard(user: SafeUser, input: {
  page?: number; pageSize?: number; type?: string; status?: string; from?: string; to?: string;
} = {}) {
  const wallet = await ensureWallet(user.id);
  const page = Number.isSafeInteger(input.page) && (input.page ?? 0) > 0 ? Math.min(input.page!, 100000) : 1;
  const pageSize = Number.isSafeInteger(input.pageSize) && (input.pageSize ?? 0) > 0 ? Math.min(input.pageSize!, 50) : 20;
  const allowedTypes = ["DEPOSIT", "WITHDRAWAL", "PURCHASE", "RESERVATION_PAYMENT", "REFUND", "ADMIN_CREDIT", "ADMIN_DEBIT", "REVERSAL", "ADJUSTMENT"];
  const allowedStatuses = ["POSTED", "PENDING", "FAILED", "REVERSED"];
  if (input.type && !allowedTypes.includes(input.type)) throw badRequest("نوع تراکنش نامعتبر است");
  if (input.status && !allowedStatuses.includes(input.status)) throw badRequest("وضعیت تراکنش نامعتبر است");
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (input.from) {
    const from = new Date(input.from + "T00:00:00.000Z");
    if (!Number.isFinite(from.getTime())) throw badRequest("تاریخ شروع نامعتبر است");
    dateFilter.gte = from;
  }
  if (input.to) {
    const to = new Date(input.to + "T23:59:59.999Z");
    if (!Number.isFinite(to.getTime())) throw badRequest("تاریخ پایان نامعتبر است");
    dateFilter.lte = to;
  }
  if (dateFilter.gte && dateFilter.lte && dateFilter.gte > dateFilter.lte) throw badRequest("بازه تاریخ نامعتبر است");
  const where = {
    walletId: wallet.id,
    ...(input.type ? { type: input.type } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(Object.keys(dateFilter).length ? { createdAt: dateFilter } : {}),
  };
  const [transactions, total, totals] = await Promise.all([
    db.walletTransaction.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    db.walletTransaction.count({ where }),
    db.walletTransaction.aggregate({ where: { walletId: wallet.id, status: "POSTED" }, _sum: { creditAmount: true, debitAmount: true } }),
  ]);
  return {
    wallet: { id: wallet.id, balance: wallet.balance, currency: wallet.currency, status: wallet.status, updatedAt: wallet.updatedAt },
    summary: { totalCredits: totals._sum.creditAmount ?? 0, totalDebits: totals._sum.debitAmount ?? 0 },
    transactions,
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    limits: { minimum: TOPUP_MIN(), maximum: TOPUP_MAX(), suggested: [100000, 200000, 500000, 1000000, 2000000] },
  };
}

export async function payBookingFromWallet(user: SafeUser, bookingId: string, idempotencyKey: string) {
  if (!idempotencyKey || idempotencyKey.length > 100) throw badRequest("شناسه یکتای درخواست نامعتبر است");
  const ledgerKey = `wallet-debit:${idempotencyKey}`;
  const existing = await db.walletTransaction.findUnique({ where: { idempotencyKey: ledgerKey } });
  if (existing) {
    if (existing.userId !== user.id || existing.bookingId !== bookingId) throw badRequest("شناسه درخواست برای عملیات دیگری استفاده شده است");
    return { success: true, transactionId: existing.id, balance: existing.balanceAfter, idempotent: true };
  }
  const outcome = await db.$transaction(async tx => {
    const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: { property: true } });
    if (!booking) throw notFound("رزرو یافت نشد");
    if (booking.userId !== user.id) throw forbidden();
    if (booking.status !== "PENDING_PAYMENT") throw badRequest("این رزرو در وضعیت قابل پرداخت نیست");
    if (booking.expiresAt && booking.expiresAt <= new Date()) throw badRequest("مهلت پرداخت رزرو به پایان رسیده است");
    const paid = await tx.financialPayment.findFirst({ where: { bookingId, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] } } });
    if (paid) throw badRequest("برای این رزرو قبلاً پرداخت موفق ثبت شده است");
    const payment = await tx.financialPayment.create({
      data: { userId: user.id, bookingId, amount: booking.totalAmount, currency: CURRENCY, purpose: "BOOKING", gateway: "WALLET", status: "SUCCESS", idempotencyKey: `wallet-payment:${idempotencyKey}`, verifiedAt: new Date() },
    });
    const ledger = await debit(tx, {
      userId: user.id, amount: booking.totalAmount, type: "RESERVATION_PAYMENT", description: `پرداخت رزرو ${booking.code} از کیف پول`,
      idempotencyKey: ledgerKey, financialPaymentId: payment.id, bookingId,
    });
    const next = booking.property.instantBooking ? "CONFIRMED" : "PENDING_APPROVAL";
    await tx.booking.update({ where: { id: bookingId }, data: { status: next } });
    await tx.bookingEvent.create({ data: { bookingId, type: "STATUS_CHANGED", fromStatus: "PENDING_PAYMENT", toStatus: next, actorId: user.id } });
    return { transactionId: ledger.id, balance: ledger.balanceAfter, bookingStatus: next };
  }, { maxWait: 15000, timeout: 30000 });
  await notifyUser(user.id, "پرداخت با کیف پول موفق", "مبلغ رزرو از کیف پول شما کسر شد.", "/account?tab=bookings");
  await audit({ actorId: user.id, action: "WALLET_BOOKING_PAYMENT", entity: "Booking", entityId: bookingId, meta: { transactionId: outcome.transactionId } });
  return { success: true, ...outcome, idempotent: false };
}

export async function adminFinanceOverview(user: SafeUser, query?: string) {
  assertAdmin(user);
  const q = query?.trim();
  const [walletsSum, paymentsSum, ledgerSum, pendingPayments, failedPayments, wallets, payments, ledgerEntries] = await Promise.all([
    db.wallet.aggregate({ _sum: { balance: true }, _count: { _all: true } }),
    db.financialPayment.aggregate({ where: { status: { in: ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"] } }, _sum: { amount: true }, _count: { _all: true } }),
    db.walletTransaction.aggregate({ where: { status: "POSTED" }, _sum: { creditAmount: true, debitAmount: true } }),
    db.financialPayment.count({ where: { status: "PENDING" } }),
    db.financialPayment.count({ where: { status: { in: ["FAILED", "CANCELLED", "EXPIRED"] } } }),
    db.wallet.findMany({ where: q ? { user: { OR: [{ phone: { contains: q } }, { fullName: { contains: q } }] } } : {}, include: { user: { select: { id: true, fullName: true, phone: true } } }, orderBy: { updatedAt: "desc" }, take: 50 }),
    db.financialPayment.findMany({ where: q ? { OR: [{ authority: { contains: q } }, { refId: { contains: q } }, { id: { contains: q } }, { user: { phone: { contains: q } } }] } : {}, include: { user: { select: { id: true, fullName: true, phone: true } }, booking: { select: { id: true, code: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.walletTransaction.count(),
  ]);
  return {
    summary: {
      walletsCount: walletsSum._count._all, walletLiability: walletsSum._sum.balance ?? 0,
      successfulPaymentCount: paymentsSum._count._all, successfulPaymentVolume: paymentsSum._sum.amount ?? 0,
      walletCredits: ledgerSum._sum.creditAmount ?? 0, walletDebits: ledgerSum._sum.debitAmount ?? 0,
      pendingPayments,
      failedPayments,
      ledgerEntries,
    },
    wallets: wallets.map(w => ({ id: w.id, userId: w.userId, user: w.user, balance: w.balance, status: w.status, updatedAt: w.updatedAt })),
    payments,
    accountingNote: "موجودی کیف پول بدهی پلتفرم به کاربران است و درآمد ویلاسنتو محسوب نمی‌شود. بازپرداخت‌های این بخش به کیف پول انجام می‌شوند.",
  };
}

export async function adminAdjustWallet(user: SafeUser, input: { userId: string; amount: number; direction: "CREDIT" | "DEBIT"; reason: string; idempotencyKey: string }) {
  assertAdmin(user); assertMoney(input.amount);
  if (!input.reason?.trim() || input.reason.trim().length < 5 || input.reason.length > 500) throw badRequest("دلیل اصلاح موجودی را دقیق وارد کنید");
  const txRow = await db.$transaction(async tx => {
    if (!await tx.user.findUnique({ where: { id: input.userId } })) throw notFound("کاربر یافت نشد");
    const key = `admin-adjust:${input.idempotencyKey}`;
    const old = await tx.walletTransaction.findUnique({ where: { idempotencyKey: key } });
    if (old) {
      const expectedType = input.direction === "CREDIT" ? "ADMIN_CREDIT" : "ADMIN_DEBIT";
      const expectedAmount = input.direction === "CREDIT" ? old.creditAmount : old.debitAmount;
      if (old.userId !== input.userId || old.type !== expectedType || expectedAmount !== input.amount) throw badRequest("شناسه اصلاح موجودی قبلاً برای عملیات دیگری استفاده شده است");
      return old;
    }
    return input.direction === "CREDIT"
      ? credit(tx, { userId: input.userId, amount: input.amount, type: "ADMIN_CREDIT", description: input.reason.trim(), idempotencyKey: key, createdById: user.id })
      : debit(tx, { userId: input.userId, amount: input.amount, type: "ADMIN_DEBIT", description: input.reason.trim(), idempotencyKey: key, createdById: user.id });
  }, { maxWait: 15000, timeout: 30000 });
  await audit({ actorId: user.id, action: "WALLET_ADMIN_ADJUSTMENT", entity: "WalletTransaction", entityId: txRow.id, meta: { targetUserId: input.userId, direction: input.direction, amount: input.amount, reason: input.reason } });
  await notifyUser(input.userId, "تغییر موجودی کیف پول", `موجودی شما به مبلغ ${input.amount.toLocaleString("fa-IR")} تومان ${input.direction === "CREDIT" ? "افزایش" : "کاهش"} یافت. دلیل: ${input.reason.trim()}`);
  return txRow;
}

export async function adminSetWalletStatus(user: SafeUser, input: { walletId: string; status: "ACTIVE" | "SUSPENDED" | "BLOCKED"; reason: string }) {
  assertAdmin(user);
  if (!input.reason?.trim() || input.reason.trim().length < 5 || input.reason.length > 500) throw badRequest("دلیل تغییر وضعیت کیف پول الزامی است");
  const wallet = await db.wallet.findUnique({ where: { id: input.walletId } });
  if (!wallet) throw notFound("کیف پول یافت نشد");
  const updated = await db.wallet.update({ where: { id: wallet.id }, data: { status: input.status } });
  await audit({ actorId: user.id, action: "WALLET_STATUS_CHANGED", entity: "Wallet", entityId: wallet.id, meta: { userId: wallet.userId, from: wallet.status, to: input.status, reason: input.reason.trim() } });
  await notifyUser(wallet.userId, "وضعیت کیف پول تغییر کرد", `وضعیت کیف پول شما تغییر کرد. دلیل: ${input.reason.trim()}`);
  return updated;
}

export async function adminRefundToWallet(user: SafeUser, input: { paymentId: string; amount: number; reason: string; idempotencyKey: string }) {
  assertAdmin(user); assertMoney(input.amount);
  if (!input.reason?.trim() || input.reason.trim().length < 5) throw badRequest("دلیل بازپرداخت الزامی است");
  const payment = await db.financialPayment.findUnique({ where: { id: input.paymentId } });
  if (!payment || payment.purpose !== "BOOKING" || !["SUCCESS", "PARTIALLY_REFUNDED"].includes(payment.status)) throw badRequest("فقط پرداخت موفق رزرو قابل بازپرداخت داخلی به کیف پول است؛ شارژ کیف پول باید از مسیر جداگانه رسیدگی شود");
  if (input.amount > payment.amount - payment.refundedAmount) throw badRequest("مبلغ بازپرداخت از مبلغ پرداخت‌نشده بیشتر است");
  const txRow = await db.$transaction(async tx => {
    const key = `admin-refund:${input.idempotencyKey}`;
    const old = await tx.walletTransaction.findUnique({ where: { idempotencyKey: key } });
    if (old) {
      if (old.financialPaymentId !== payment.id || old.creditAmount !== input.amount) throw badRequest("شناسه بازپرداخت قبلاً برای تراکنش دیگری استفاده شده است");
      return old;
    }
    const claim = await tx.financialPayment.updateMany({
      where: { id: payment.id, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] }, refundedAmount: payment.refundedAmount },
      data: { refundedAmount: { increment: input.amount }, status: payment.refundedAmount + input.amount >= payment.amount ? "REFUNDED" : "PARTIALLY_REFUNDED" },
    });
    if (claim.count !== 1) throw badRequest("تراکنش هم‌زمان تغییر کرده است؛ صفحه را تازه‌سازی کنید");
    return credit(tx, { userId: payment.userId, amount: input.amount, type: "REFUND", description: `بازپرداخت به کیف پول: ${input.reason.trim()}`, idempotencyKey: key, financialPaymentId: payment.id, bookingId: payment.bookingId ?? undefined, createdById: user.id, allowInactive: true });
  }, { maxWait: 15000, timeout: 30000 });
  await audit({ actorId: user.id, action: "FINANCIAL_REFUND_TO_WALLET", entity: "WalletTransaction", entityId: txRow.id, meta: { paymentId: payment.id, amount: input.amount, reason: input.reason } });
  await notifyUser(payment.userId, "بازپرداخت انجام شد", `مبلغ ${input.amount.toLocaleString("fa-IR")} تومان به کیف پول شما بازگردانده شد.`);
  return txRow;
}

export async function refundBookingToWalletInTransaction(
  tx: Prisma.TransactionClient, bookingId: string, amount: number, reason: string,
) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const payment = await tx.financialPayment.findFirst({
    where: { bookingId, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!payment) return null;
  const refundAmount = Math.min(amount, payment.amount - payment.refundedAmount);
  if (refundAmount <= 0) return null;
  const claim = await tx.financialPayment.updateMany({
    where: { id: payment.id, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] }, refundedAmount: payment.refundedAmount },
    data: {
      refundedAmount: { increment: refundAmount },
      status: payment.refundedAmount + refundAmount >= payment.amount ? "REFUNDED" : "PARTIALLY_REFUNDED",
    },
  });
  if (claim.count !== 1) throw badRequest("تراکنش پرداخت هم‌زمان تغییر کرده است؛ عملیات رزرو دوباره بررسی شود");
  const transaction = await credit(tx, {
    userId: payment.userId, amount: refundAmount, type: "REFUND", description: reason,
    idempotencyKey: `booking-refund:${bookingId}:${payment.id}`,
    financialPaymentId: payment.id, bookingId, allowInactive: true,
  });
  return { userId: payment.userId, amount: refundAmount, transaction };
}

export async function refundBookingToWallet(bookingId: string, amount: number, reason: string) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const payment = await db.financialPayment.findFirst({ where: { bookingId, status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] } }, orderBy: { createdAt: "desc" } });
  if (!payment) return null;
  const refundAmount = Math.min(amount, payment.amount - payment.refundedAmount);
  if (refundAmount <= 0) return null;
  const result = await db.$transaction(async tx => refundBookingToWalletInTransaction(tx, bookingId, refundAmount, reason), { maxWait: 15000, timeout: 30000 });
  if (result) await notifyUser(result.userId, "بازپرداخت رزرو به کیف پول", `مبلغ ${result.amount.toLocaleString("fa-IR")} تومان به کیف پول شما بازگردانده شد.`, "/account?tab=wallet");
  return result?.transaction ?? null;
}

export async function reconcileFinancialRecords(user: SafeUser) {
  assertAdmin(user);
  const topups = await db.financialPayment.findMany({ where: { purpose: "WALLET_TOPUP", status: "SUCCESS" }, orderBy: { createdAt: "asc" }, take: 500 });
  let recovered = 0;
  for (const payment of topups) {
    const key = `payment:${payment.id}`;
    if (!await db.walletTransaction.findUnique({ where: { idempotencyKey: key } })) {
      await db.$transaction(tx => credit(tx, { userId: payment.userId, amount: payment.amount, type: "DEPOSIT", description: "بازیابی شارژ تأییدشده در تطبیق مالی", idempotencyKey: key, financialPaymentId: payment.id, allowInactive: true }), { maxWait: 15000, timeout: 30000 });
      recovered++;
    }
  }
  const wallets = await db.wallet.findMany({ include: { transactions: { where: { status: "POSTED" }, select: { creditAmount: true, debitAmount: true } } } });
  const mismatches = wallets.flatMap(wallet => {
    const balance = wallet.transactions.reduce((sum, row) => sum + row.creditAmount - row.debitAmount, 0);
    return balance === wallet.balance ? [] : [{ walletId: wallet.id, userId: wallet.userId, storedBalance: wallet.balance, ledgerBalance: balance }];
  });
  await audit({ actorId: user.id, action: "FINANCIAL_RECONCILIATION", entity: "Wallet", meta: { recoveredTopups: recovered, mismatches: mismatches.length } });
  return { recoveredTopups: recovered, mismatches };
}
