import { handler, ok, notFound } from "@/server/http";
import { db } from "@/lib/db";
import QRCode from "qrcode";
import { publicBaseUrl } from "@/server/bots/config";
import { money, shortMoney } from "@/lib/fa";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/properties/[id]/share — share payload for the graphic share page:
 * canonical public URL, honest price line, and a QR code SVG of the listing URL.
 */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const p = await db.property.findUnique({
    where: { id },
    select: {
      id: true, slug: true, code: true, title: true, transactionType: true, status: true,
      salePrice: true, rahnAmount: true, rentAmount: true,
      city: { select: { name: true } },
      images: { orderBy: { sort: "asc" }, take: 1, select: { url: true } },
    },
  });
  if (!p) throw notFound("ملک یافت نشد");
  if (p.status !== "PUBLISHED") throw notFound("این آگهی قابل اشتراک‌گذاری نیست");

  const path = p.transactionType === "STAY"
    ? `/stay/${encodeURIComponent(p.slug ?? p.id)}`
    : `/property/${encodeURIComponent(p.slug ?? p.id)}`;
  const base = publicBaseUrl().replace(/\/+$/, "");
  const url = base + path;

  const price = p.transactionType === "SALE"
    ? (p.salePrice != null ? money(p.salePrice) + " تومان" : "قیمت توافقی")
    : p.transactionType === "RAHN"
      ? (p.rahnAmount != null ? "رهن " + money(p.rahnAmount) + (p.rentAmount ? " + اجارهٔ " + money(p.rentAmount) : "") : "توافقی")
      : (p.rentAmount != null ? shortMoney(p.rentAmount) + " تومان / شب" : "توافقی");

  const qrSvg = await QRCode.toString(url, {
    type: "svg",
    width: 480,
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#0f172a", light: "#ffffff" },
  });

  return ok({
    id: p.id,
    code: p.code,
    title: p.title,
    city: p.city?.name ?? null,
    price,
    url,
    image: p.images[0]?.url ?? null,
    qrSvg,
  });
});
