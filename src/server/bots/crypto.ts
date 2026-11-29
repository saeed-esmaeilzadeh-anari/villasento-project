import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "crypto";

/**
 * Bot-token encryption (AES-256-GCM) and secret comparison helpers.
 *
 * Key source: BOT_TOKEN_ENCRYPTION_KEY environment variable
 * (32 random bytes, hex-encoded = 64 hex chars). If the key is missing or
 * malformed, saving tokens is REFUSED — raw tokens are never persisted.
 */

const KEY_CACHE = { buf: null as Buffer | null };

export class BotCryptoError extends Error {}

/** Returns the 32-byte encryption key, or null when not configured. */
export function tokenEncryptionKey(): Buffer | null {
  if (KEY_CACHE.buf) return KEY_CACHE.buf;
  const raw = process.env.BOT_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  let buf: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) buf = Buffer.from(raw, "hex");
  else if (/^[A-Za-z0-9_-]{43}$/.test(raw)) buf = Buffer.from(raw, "base64url");
  else if (/^[A-Za-z0-9+/]{44}==$/.test(raw)) buf = Buffer.from(raw, "base64");
  if (buf && buf.length === 32) {
    KEY_CACHE.buf = buf;
    return buf;
  }
  return null;
}

/** True when tokens can be encrypted with the current environment. */
export function tokenEncryptionReady(): boolean {
  return tokenEncryptionKey() != null;
}

/** Encrypt a bot token → "v1.<iv>.<tag>.<ciphertext>" (base64url parts). */
export function encryptToken(plain: string): string {
  const key = tokenEncryptionKey();
  if (!key) throw new BotCryptoError("کلید رمزنگاری توکن (BOT_TOKEN_ENCRYPTION_KEY) تنظیم نشده است");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    enc.toString("base64url"),
  ].join(".");
}

/** Decrypt a stored token ciphertext; throws when it cannot be opened. */
export function decryptToken(ciphertext: string): string {
  const key = tokenEncryptionKey();
  if (!key) throw new BotCryptoError("کلید رمزنگاری توکن (BOT_TOKEN_ENCRYPTION_KEY) تنظیم نشده است");
  const parts = ciphertext.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new BotCryptoError("قالب توکن ذخیره‌شده معتبر نیست");
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const data = Buffer.from(parts[3], "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Masked display form for the admin panel (never reveals the secret). */
export function maskToken(token: string): string {
  const clean = token.trim();
  if (clean.length <= 10) return "•".repeat(Math.max(clean.length, 4));
  // Telegram/Bale tokens look like <digits>:<A-Za-z0-9_->
  const colon = clean.indexOf(":");
  if (colon > 0 && colon < clean.length - 1) {
    return `${clean.slice(0, colon)}:${clean.slice(colon + 1, colon + 3)}${"•".repeat(8)}`;
  }
  return `${clean.slice(0, 4)}${"•".repeat(8)}`;
}

/** Constant-time string comparison for secrets. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) {
    // still burn comparable time to keep the check uniform
    timingSafeEqual(bb, bb);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

/** SHA-256 hash of a short-lived connect code (the code itself is never stored). */
export function hashConnectCode(provider: string, code: string): string {
  return createHash("sha256").update(`${provider}:${code.trim().toUpperCase()}`).digest("hex");
}

/** Random URL-safe webhook secret (fits the Telegram secret_token charset). */
export function generateWebhookSecret(): string {
  return randomBytes(24).toString("base64url").replace(/[-_]/g, "Rr");
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous 0/O/1/I

/** Human-typable one-time connect code (8 chars, grouped XXXX-XXXX). */
export function generateConnectCode(): string {
  const buf = randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}
