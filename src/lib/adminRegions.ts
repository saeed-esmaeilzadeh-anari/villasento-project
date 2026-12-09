export const ADMIN_REGION_PAGE_SIZE = 50;

export type AdminRegionSearchFields = {
  name: string;
  nameEn: string;
  altNames?: string | null;
  path?: string | null;
};

export function normalizeAdminRegionSearch(value: string): string {
  return value
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa");
}

export function filterAdminRegions<T extends AdminRegionSearchFields>(rows: T[], query: string): T[] {
  const needle = normalizeAdminRegionSearch(query);
  if (!needle) return rows;
  return rows.filter((row) =>
    [row.name, row.nameEn, row.altNames ?? "", row.path ?? ""]
      .some((value) => normalizeAdminRegionSearch(value).includes(needle))
  );
}

export function paginateAdminRegions<T>(rows: T[], page: number, pageSize = ADMIN_REGION_PAGE_SIZE): T[] {
  const size = Math.max(1, Math.floor(pageSize) || ADMIN_REGION_PAGE_SIZE);
  const safePage = Math.max(0, Math.floor(page) || 0);
  return rows.slice(safePage * size, (safePage + 1) * size);
}

export function adminRegionPageCount(total: number, pageSize = ADMIN_REGION_PAGE_SIZE): number {
  const size = Math.max(1, Math.floor(pageSize) || ADMIN_REGION_PAGE_SIZE);
  return Math.ceil(Math.max(0, total) / size);
}
