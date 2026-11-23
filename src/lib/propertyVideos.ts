export type PropertyVideo = {
  url: string;
  posterUrl: string | null;
};

const SERIALIZED_VIDEO_LIST_PREFIX = "villasento:video-list:v1:";
export const MAX_PROPERTY_VIDEOS = 5;

/**
 * Normalize user/API supplied videos and keep one stable, de-duplicated order.
 * The current database has a single legacy videoUrl column, so multiple
 * videos are encoded behind a versioned prefix in that text column. A legacy
 * single URL remains a plain URL and is therefore backward compatible.
 */
export function normalizePropertyVideos(value: unknown): PropertyVideo[] {
  if (!Array.isArray(value)) return [];

  const result: PropertyVideo[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as { url?: unknown; posterUrl?: unknown };
    if (typeof candidate.url !== "string") continue;

    const url = candidate.url.trim();
    if (!url || seen.has(url)) continue;

    const posterUrl = typeof candidate.posterUrl === "string" && candidate.posterUrl.trim()
      ? candidate.posterUrl.trim()
      : null;

    result.push({ url, posterUrl });
    seen.add(url);
    if (result.length >= MAX_PROPERTY_VIDEOS) break;
  }

  return result;
}

export function parseStoredPropertyVideos(
  videoUrl: string | null | undefined,
  videoPosterUrl?: string | null,
): PropertyVideo[] {
  const stored = videoUrl?.trim();
  if (!stored) return [];

  if (stored.startsWith(SERIALIZED_VIDEO_LIST_PREFIX)) {
    try {
      const parsed: unknown = JSON.parse(stored.slice(SERIALIZED_VIDEO_LIST_PREFIX.length));
      return normalizePropertyVideos(parsed);
    } catch {
      return [];
    }
  }

  return [{ url: stored, posterUrl: videoPosterUrl?.trim() || null }];
}

export function serializePropertyVideos(videos: unknown): {
  videoUrl: string | null;
  videoPosterUrl: string | null;
} {
  const normalized = normalizePropertyVideos(videos);
  if (normalized.length === 0) {
    return { videoUrl: null, videoPosterUrl: null };
  }

  const first = normalized[0];
  return {
    videoUrl: normalized.length === 1
      ? first.url
      : SERIALIZED_VIDEO_LIST_PREFIX + JSON.stringify(normalized),
    videoPosterUrl: first.posterUrl,
  };
}
