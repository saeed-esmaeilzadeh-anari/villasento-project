import assert from "node:assert/strict";
import {
  MAX_PROPERTY_VIDEOS,
  parseStoredPropertyVideos,
  serializePropertyVideos,
} from "../src/lib/propertyVideos.ts";

const legacy = parseStoredPropertyVideos("/api/files/2026-11/legacy.mp4", "/api/files/2026-11/poster.webp");
assert.deepEqual(legacy, [{
  url: "/api/files/2026-11/legacy.mp4",
  posterUrl: "/api/files/2026-11/poster.webp",
}], "legacy single-video records remain readable");

const single = serializePropertyVideos([{
  url: "/api/files/2026-11/single.mp4",
  posterUrl: "/api/files/2026-11/single.webp",
}]);
assert.equal(single.videoUrl, "/api/files/2026-11/single.mp4", "one video keeps the legacy storage format");
assert.equal(single.videoPosterUrl, "/api/files/2026-11/single.webp");

const expected = [
  { url: "/api/files/2026-11/first.mp4", posterUrl: "/api/files/2026-11/first.webp" },
  { url: "/api/files/2026-11/second.webm", posterUrl: null },
  { url: "https://cdn.example.test/third.mp4", posterUrl: null },
];
const stored = serializePropertyVideos(expected);
assert.ok(stored.videoUrl?.startsWith("villasento:video-list:v1:"), "multiple videos use the versioned format");
assert.deepEqual(
  parseStoredPropertyVideos(stored.videoUrl, stored.videoPosterUrl),
  expected,
  "multiple videos round-trip without changing order or posters",
);

const duplicates = serializePropertyVideos([
  expected[0],
  expected[0],
  expected[1],
  expected[2],
]);
assert.deepEqual(parseStoredPropertyVideos(duplicates.videoUrl, duplicates.videoPosterUrl), expected);
assert.deepEqual(serializePropertyVideos([]), { videoUrl: null, videoPosterUrl: null });
assert.equal(
  parseStoredPropertyVideos(
    serializePropertyVideos(Array.from({ length: MAX_PROPERTY_VIDEOS + 2 }, (_, index) => ({
      url: `/api/files/2026-11/${index}.mp4`,
    }))).videoUrl,
  ).length,
  MAX_PROPERTY_VIDEOS,
  "the storage contract enforces the five-video cap",
);

console.log("Property video compatibility tests passed.");
