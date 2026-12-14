import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import * as HostStays from "@/server/services/hostStays";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return ok(await HostStays.getHostStay(user, id));
});

const updateSchema = z.object({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(30).max(5000),
  type: z.enum(["VILLA", "GARDEN_VILLA", "GARDEN", "HOUSE", "APARTMENT"]),
  provinceId: z.string().optional(),
  provinceRegionId: z.string().optional(),
  cityRegionId: z.string().optional(),
  cityId: z.string().optional(),
  regionId: z.string().optional(),
  address: z.string().trim().min(5).max(500),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lng: z.number().finite().min(-180).max(180).nullable().optional(),
  buildArea: z.number().int().min(0).max(1000000).nullable().optional(),
  landArea: z.number().int().min(0).max(1000000).nullable().optional(),
  bedrooms: z.number().int().min(0).max(30),
  bathrooms: z.number().int().min(0).max(20),
  floors: z.number().int().min(1).max(30),
  capacity: z.number().int().min(1).max(50),
  beds: z.number().int().min(0).max(50),
  basePrice: z.number().int().positive(),
  weekendPrice: z.number().int().min(0),
  cleaningFee: z.number().int().min(0),
  deposit: z.number().int().min(0),
  minNights: z.number().int().min(1).max(30),
  checkInTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  checkOutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  rules: z.string().max(3000),
  cancelPolicy: z.enum(["FLEXIBLE", "MODERATE", "STRICT"]),
  instantBooking: z.boolean(),
  images: z.array(z.string()).min(1).max(20),
  videos: z.array(z.object({
    url: z.string().trim().min(1).max(2048),
    posterUrl: z.string().trim().max(2048).nullable(),
  })).max(5).optional(),
  amenityKeys: z.array(z.string().min(1).max(80)).max(50),
});

export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await parseBody(req, updateSchema);
  return ok(await HostStays.updateHostStay(user, id, body));
});
