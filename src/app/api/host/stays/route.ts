import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import * as HostStays from "@/server/services/hostStays";
import { hostStaySchema } from "@/server/schemas/hostStay";



export const GET = handler(async () => {
  const user = await requireUser();
  return ok(await HostStays.listHostStays(user));
});

export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, hostStaySchema);
  return ok(await HostStays.createHostStay(user, body), { status: 201 });
});
