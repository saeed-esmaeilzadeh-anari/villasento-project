// Minimal standalone stub of next/headers for service-layer test bundles only.
// Services under test never read cookies directly; requireUser() is not exercised
// in these bundles (SafeUser objects are constructed inline).
export function cookies() {
  return {
    get: () => undefined,
    getAll: () => [],
    set: () => { throw new Error("cookies.set unavailable in test stub"); },
    delete: () => {},
  };
}
export function headers() {
  return new Headers();
}

const nextHeadersStub = { cookies, headers };
export default nextHeadersStub;
