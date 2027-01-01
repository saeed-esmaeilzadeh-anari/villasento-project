import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);

// loading.tsx streams the response: pages below it answer 200 instead of 404/308.
const app = files("src/app");
const statusPages = app.filter((f) => /page\.tsx$/.test(f) && /\b(notFound|permanentRedirect|redirect)\(/.test(fs.readFileSync(f, "utf8")));
for (const loading of app.filter((f) => /loading\.(t|j)sx?$/.test(f))) {
  const covered = statusPages.filter((p) => p.startsWith(path.dirname(loading) + path.sep));
  assert.deepEqual(covered, [], `${loading} would break HTTP status codes of these pages`);
}

const read = (f) => fs.readFileSync(f, "utf8");
assert.match(read("src/app/layout.tsx"), /<NavigationProgress \/>/);
assert.match(read("src/components/ui/button.tsx"), /disabled=\{disabled \|\| busy\}/);
assert.match(read("src/app/globals.css"), /prefers-reduced-motion: reduce\) \{\s*\.vs-skeleton::after/);

console.log(`Loading system checks passed (${statusPages.length} status-code pages kept free of loading.tsx).`);
