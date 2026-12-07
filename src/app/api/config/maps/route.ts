import { NextResponse } from "next/server";
import { getNeshanMapKey } from "@/lib/maps/neshan-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The Neshan Web key is public by design. Read it at request time instead of
 * embedding NEXT_PUBLIC_* into the client bundle at build time.
 */
export async function GET() {
  const neshanMapKey = getNeshanMapKey(process.env);

  return NextResponse.json(
    { neshanMapKey },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
      },
    }
  );
}
