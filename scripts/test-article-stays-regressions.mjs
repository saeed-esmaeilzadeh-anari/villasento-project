import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [
  adminApi, contentService, articleListPage, articleDetailPage, cmsEditor,
  ownerStayRoute, ownerStayItemRoute, adminStayRoute, stayService,
  stayView, adminListings, uploadRoute,
] = await Promise.all([
  read("../src/app/api/admin/[section]/route.ts"),
  read("../src/server/services/content.ts"),
  read("../src/app/articles/page.tsx"),
  read("../src/app/article/[slug]/page.tsx"),
  read("../src/views/admin/Cms.tsx"),
  read("../src/app/api/host/stays/route.ts"),
  read("../src/app/api/host/stays/[id]/route.ts"),
  read("../src/app/api/admin/stays/[id]/route.ts"),
  read("../src/server/services/hostStays.ts"),
  read("../src/views/HostStaysView.tsx"),
  read("../src/views/admin/Listings.tsx"),
  read("../src/app/api/upload/route.ts"),
]);

function check(condition, message) {
  assert.ok(condition, message);
  console.log("✓ " + message);
}

check(/const articleData = \{\s*\.\.\.\(body\.data \?\? \{\}\),\s*\.\.\.\(id \? \{ id \} : \{\}\)\s*\}/.test(adminApi), "article API forwards body.id to upsertArticle");
check(/const saved = current\s*\?\s*await db\.article\.update\(\{ where: \{ id: current\.id \}, data: payload \}\)\s*:\s*await db\.article\.create/.test(contentService), "article upsert updates an existing record when an ID is supplied");
check(/throw new ApiError\(409, .*ARTICLE_SLUG_CONFLICT/.test(contentService), "duplicate article slug returns HTTP 409");
check(/explicitSlug \? normalizeArticleSlug\(data\.slug!\) : current\.slug/.test(contentService), "article edits preserve the existing slug by default");
check(/current\?\.isPublished && slug !== current\.slug/.test(contentService), "published article slug changes are blocked without a redirect model");
check(/data\.coverUrl !== undefined \? \{ coverUrl: data\.coverUrl\?\.trim\(\) \|\| null \} : \{\}/.test(contentService), "cover image is preserved when a replacement is not submitted");
check(/publishedAt: nextPublished\s*\?\s*\(current\?\.publishedAt \?\? new Date\(\)\)/.test(contentService), "article publication timestamps are preserved on edits");
check(contentService.includes('revalidatePath("/articles")') && contentService.includes("revalidatePath("), "article writes trigger public route revalidation");
check(articleListPage.includes("articles.map((article)") && !articleListPage.includes("indexableArticles.map"), "published articles remain visible below the SEO indexing threshold");
check(/error instanceof ApiError && error\.status === 404/.test(articleDetailPage) && /throw error/.test(articleDetailPage), "article detail propagates infrastructure failures instead of hiding them as 404");
check(cmsEditor.includes('{edit && (') && cmsEditor.includes('key={edit.id ?? "new"}') && cmsEditor.includes('useState(article?.title ?? "")'), "article editor remounts with the selected record and initializes all fields from it");
check(cmsEditor.includes('id="ar-slug"') && cmsEditor.includes("disabled={Boolean(article?.id && article.isPublished)}"), "article editor exposes draft slug editing while protecting published URLs");
check(cmsEditor.includes("slug: slug.trim() || undefined"), "article editor sends an explicitly supplied slug");
check(cmsEditor.includes('categoryId: categoryId === "none" ? null : categoryId'), "article editor explicitly clears category");

check(ownerStayRoute.includes('import { hostStaySchema } from "@/server/schemas/hostStay"') && ownerStayItemRoute.includes("parseBody(req, hostStaySchema)") && adminStayRoute.includes("parseBody(req, hostStaySchema)"), "owner/admin endpoints share accommodation validation");
check(/where: \{ id, hostId: user\.id, transactionType: "STAY" \}/.test(stayService), "owner accommodation editing remains constrained by host ownership");
check(/function assertStayAdmin\(user: SafeUser\)[\s\S]*?user\.role !== "ADMIN" && user\.role !== "SUPER_ADMIN"/.test(stayService) && adminStayRoute.includes("getAdminHostStay") && adminStayRoute.includes("updateAdminHostStay"), "administrator accommodation API enforces role authorization server-side");
check(stayView.includes("/api/admin/stays/") && stayView.includes("/api/host/stays/") && stayView.includes("api.get<HostStay>"), "accommodation edit loads the latest server record");
check(stayView.includes("adminEditing ?") && stayView.includes("/api/admin/stays/") && stayView.includes("/api/host/stays/"), "accommodation save selects the appropriate owner/admin endpoint");
check(adminListings.includes("/host/stays?adminEdit=") && adminListings.includes("ویرایش اقامتگاه"), "admin listings expose accommodation editing");
check(stayView.includes("const draftUploads = [...new Set([...newlyUploadedImageUrls, ...newlyUploadedVideoUrls])]") && !stayView.includes("const localFormMedia"), "discarding a draft does not delete previously persisted media");
check(stayService.includes('status: "PENDING", expiresAt: null') && !stayService.includes('status: "PENDING", publishedAt: null, expiresAt: null'), "owner reapproval preserves historical publication timestamp");


const adminUpdateStart = stayService.indexOf("export async function updateAdminHostStay");
const adminUpdateEnd = stayService.indexOf("\nexport async function createHostStay", adminUpdateStart);
const adminUpdateSource = stayService.slice(adminUpdateStart, adminUpdateEnd < 0 ? undefined : adminUpdateEnd);
check(/input\.videos !== undefined \? serializePropertyVideos\(input\.videos\) : \{\}/.test(adminUpdateSource), "admin updates preserve existing videos when videos are omitted");
check(adminUpdateStart >= 0 && !/status\s*:|publishedAt\s*:|bookings|calendarDay|booking\.|payment\.|refund\./.test(adminUpdateSource), "admin detail edits do not demote status or mutate booking/payment/calendar records");
check(/await db\.\$transaction\(async \(tx\) => \{[\s\S]*?tx\.propertyImage\.deleteMany[\s\S]*?tx\.propertyImage\.createMany[\s\S]*?tx\.propertyAmenity\.deleteMany/.test(adminUpdateSource), "admin accommodation fields, images and amenities update transactionally");
check(
  ["article", "banner", "user", "agentProfile", "supportMessage", "propertyVerification"].every((model) =>
    uploadRoute.includes(`db.${model}.findFirst`)
  ),
  "upload deletion refuses files still referenced by article, banner, profile, support or verification records",
);

console.log("\nArticle and accommodation source-contract regression checks passed.");
