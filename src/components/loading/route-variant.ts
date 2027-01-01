export type LoadingVariant = "home" | "results" | "detail" | "article" | "dashboard" | "form";

/** شکل اسکلتون متناسب با مسیر (هم مسیرهای Next و هم مسیرهای hash). */
export function variantForPath(path: string): LoadingVariant {
  const clean = path.split("?")[0].replace(/\/+$/, "") || "/";
  if (clean === "/") return "home";
  if (/^\/(stay|property)\/[^/]+/.test(clean)) return "detail";
  if (/^\/(article|page)\//.test(clean)) return "article";
  if (/^\/(admin|account|host|dashboard|requests|compare)(\/|$)/.test(clean)) return "dashboard";
  if (/^\/(new-listing|marketing)(\/|$)/.test(clean)) return "form";
  return "results";
}
