// Minimal standalone stub of next/server for service-layer test bundles only.
export class NextResponse extends Response {
  static json(data, init) {
    const headers = new Headers(init?.headers || {});
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new Response(JSON.stringify(data), { status: init?.status ?? 200, headers });
  }
}
export default NextResponse;
