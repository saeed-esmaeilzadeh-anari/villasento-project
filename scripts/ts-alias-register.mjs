/**
 * Registers the SEO Autopilot alias-resolution hooks (see ts-alias-resolver.mjs).
 * Loaded once per suite via `node --import scripts/ts-alias-register.mjs`.
 */
import { register } from "node:module";

register("./ts-alias-resolver.mjs", import.meta.url);
