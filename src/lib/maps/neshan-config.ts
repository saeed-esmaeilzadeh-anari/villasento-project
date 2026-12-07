/**
 * Read the Neshan Web map key from the running Node process.
 * NESHAN_MAP_WEB_KEY is preferred; NEXT_PUBLIC_NESHAN_MAP_KEY remains
 * supported for deployments that already use the previous variable name.
 */
export function getNeshanMapKey(env: Record<string, string | undefined>): string {
  return (env.NESHAN_MAP_WEB_KEY ?? env.NEXT_PUBLIC_NESHAN_MAP_KEY ?? "").trim();
}
