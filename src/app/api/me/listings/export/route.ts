import { NextResponse } from "next/server";
import { handler } from "@/server/http";
import { requireUser } from "@/server/session";
import * as Props from "@/server/services/properties";

/** GET /api/me/listings/export — CSV export of the logged-in owner/agent listings */
export const GET = handler(async () => {
  const user = await requireUser();
  const res = await Props.exportMyPropertiesCsv(user);
  return new NextResponse(res.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${res.filename}"`,
    },
  });
});
