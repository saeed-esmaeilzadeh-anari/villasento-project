/**
 * VillaSento — SUPER_ADMIN bootstrap (idempotent, env-driven, NO Bun).
 *
 * Node.js port of `scripts/bootstrap-admin.ts` so the prebuilt standalone
 * bundle can bootstrap the admin account on hosts where Bun/CLI tools are
 * unavailable. Creates or repairs the main system administrator:
 *   - Phone:    INITIAL_ADMIN_PHONE  (default 09356966365)
 *   - Password: INITIAL_ADMIN_PASSWORD (REQUIRED from the environment — never in code)
 *   - Role:     SUPER_ADMIN, account active, mustChangePassword=true
 *
 * Behavior:
 *   - Existing account with that phone → promoted/repaired, never duplicated.
 *   - Password is bcrypt-hashed; the plain value is never printed or logged.
 *
 * Run (from the bundle/application root):
 *   node scripts/bootstrap-admin.mjs
 *   INITIAL_ADMIN_PASSWORD='...' node scripts/bootstrap-admin.mjs
 */
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { loadEnvIntoProcess } from "./runtime-db-sync.mjs";

loadEnvIntoProcess();

const LOG_PREFIX = "[BOOTSTRAP_ADMIN]";

async function main() {
  const phone = (process.env.INITIAL_ADMIN_PHONE || "09356966365").replace(/\D/g, "");
  const password = process.env.INITIAL_ADMIN_PASSWORD;

  if (!/^09\d{9}$/.test(phone)) {
    console.error(`${LOG_PREFIX} INITIAL_ADMIN_PHONE معتبر نیست (فرمت 09xxxxxxxxx)`);
    process.exit(1);
  }
  if (!password || password.length < 6) {
    console.error(
      `${LOG_PREFIX} INITIAL_ADMIN_PASSWORD از متغیر محیطی خوانده نشد.\n` +
      `${LOG_PREFIX} اجرای نمونه:  INITIAL_ADMIN_PASSWORD='...' node scripts/bootstrap-admin.mjs`
    );
    process.exit(1);
  }

  const db = new PrismaClient();
  try {
    const existing = await db.user.findUnique({ where: { phone } });

    if (existing) {
      await db.user.update({
        where: { id: existing.id },
        data: {
          role: "SUPER_ADMIN",
          isBlocked: false,
          mustChangePassword: true,
          passwordHash: bcrypt.hashSync(password, 12),
        },
      });
      console.log(`${LOG_PREFIX} حساب موجود با شماره ${phone} به SUPER_ADMIN ارتقا/ترمیم شد (بدون ایجاد رکورد تکراری).`);
    } else {
      await db.user.create({
        data: {
          phone,
          role: "SUPER_ADMIN",
          isBlocked: false,
          mustChangePassword: true,
          passwordHash: bcrypt.hashSync(password, 12),
        },
      });
      console.log(`${LOG_PREFIX} حساب SUPER_ADMIN با شماره ${phone} ساخته شد. رمز اولیه در اولین ورود باید تغییر کند.`);
    }
  } finally {
    try {
      await db.$disconnect();
    } catch {
      // ignore
    }
  }
}

main().catch((error) => {
  console.error(`${LOG_PREFIX} خطا:`, error?.message || error);
  process.exit(1);
});
