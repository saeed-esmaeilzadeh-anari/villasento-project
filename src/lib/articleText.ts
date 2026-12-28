/**
 * پارسر و ابزارهای متن مقاله — ماژول خالص (بدون "use client") تا هم در
 * Server Components و هم در Client Components قابل استفاده باشد.
 *
 * قرارداد محتوای مقاله (plain text با نشانه‌های سبک):
 *   `## متن`  → H2        `### متن` → H3
 *   `> متن`   → نقل‌قول
 *   `- متن`   → بولت‌لیست (خطوط متوالی)
 *   `| a | b |` → جدول با ردیف دوم جداساز `|---|---|`
 *   `![کپشن](url)` → تصویر با کپشن
 *   `[متن](/مسیر)` → لینک داخلی داخل پاراگراف‌ها/لیست‌ها
 *
 * مقاله‌های قدیمی (متن ساده بدون نشانه‌ها) هم به‌درستی به‌صورت پاراگراف رندر می‌شوند.
 */

export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "bold"; text: string };

export type ArticleBlock =
  | { kind: "h2"; text: string; id: string }
  | { kind: "h3"; text: string; id: string }
  | { kind: "paragraph"; parts: InlinePart[] }
  | { kind: "list"; items: InlinePart[][] }
  | { kind: "quote"; parts: InlinePart[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "image"; url: string; caption: string };

export type TocItem = { id: string; text: string; level: 2 | 3 };

export type ArticleFaq = { question: string; answer: string };

// ─────────────── inline parsing ───────────────

/** `[متن](href)` و `**بولد**` را داخل یک خط به تکه‌ها تبدیل می‌کند */
export function parseInline(line: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) parts.push({ kind: "text", text: line.slice(last, m.index) });
    if (m[2] !== undefined) parts.push({ kind: "link", text: m[1], href: m[2] });
    else parts.push({ kind: "bold", text: m[3] });
    last = m.index + m[0].length;
  }
  if (last < line.length) parts.push({ kind: "text", text: line.slice(last) });
  return parts.length ? parts : [{ kind: "text", text: line }];
}

// ─────────────── ids / toc / faq ───────────────

export function headingId(text: string, used: Set<string>): string {
  const base = text
    .trim()
    .replace(/\u200c/g, "-")
    .replace(/[^\p{L}\p{N}\u200c ]+/gu, "")
    .trim()
    .replace(/[\s\u200c]+/g, "-")
    .slice(0, 60) || "section";
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  used.add(id);
  return id;
}

/** فهرست مطالب از H2/H3 — قبل از رندر بدنه ساخته می‌شود تا idها یکسان بمانند */
export function extractToc(content: string): { toc: TocItem[]; body: string } {
  const lines = content.split("\n");
  const used = new Set<string>();
  const toc: TocItem[] = [];
  const out: string[] = [];
  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+)$/);
    const h3 = line.match(/^###\s+(.+)$/);
    if (h2) {
      const id = headingId(h2[1], used);
      toc.push({ id, text: h2[1].trim(), level: 2 });
      out.push(`##${JSON.stringify(id)}## ${h2[1]}`);
      continue;
    }
    if (h3) {
      const id = headingId(h3[1], used);
      toc.push({ id, text: h3[1].trim(), level: 3 });
      out.push(`###${JSON.stringify(id)}## ${h3[1]}`);
      continue;
    }
    out.push(line);
  }
  return { toc, body: out.join("\n") };
}

/** پرسش/پاسخ‌ها از بخش «سوالات متداول» (H2) با پرسش‌های H3 */
export function extractFaq(content: string): ArticleFaq[] {
  const lines = content.split("\n");
  const faq: ArticleFaq[] = [];
  let inFaqSection = false;
  let currentQ: string | null = null;
  const answerBuf: string[] = [];
  const flush = () => {
    if (currentQ && answerBuf.length) {
      faq.push({ question: currentQ, answer: answerBuf.join(" ").trim() });
    }
    answerBuf.length = 0;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (/^##\s+/.test(line)) {
      flush();
      currentQ = null;
      inFaqSection = line.replace(/^##\s+/, "").trim().includes("سوالات متداول");
      continue;
    }
    if (!inFaqSection) continue;
    if (/^###\s+/.test(line)) {
      flush();
      currentQ = line.replace(/^###\s+/, "").trim();
      continue;
    }
    if (line && currentQ) answerBuf.push(line.replace(/^-\s*/, ""));
  }
  flush();
  return faq;
}

// ─────────────── block parsing ───────────────

function parseBlocks(body: string): ArticleBlock[] {
  const lines = body.split("\n");
  const blocks: ArticleBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];

  const flushPara = () => {
    if (para.length) {
      blocks.push({ kind: "paragraph", parts: parseInline(para.join(" ").trim()) });
      para = [];
    }
  };
  const flushList = () => {
    if (list.length) {
      blocks.push({ kind: "list", items: list.map((li) => parseInline(li)) });
      list = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) { flushPara(); flushList(); continue; }

    // heading با id تزریق‌شده از extractToc: `##"id"## عنوان`
    const h2WithId = line.match(/^##"([^"]+)"##\s*(.+)$/);
    const h3WithId = line.match(/^###"([^"]+)"##\s*(.+)$/);
    const h3Plain = line.match(/^###\s+(.+)$/);
    const h2Plain = line.match(/^##\s+(.+)$/);
    flushPara(); flushList();
    if (h2WithId) { blocks.push({ kind: "h2", text: h2WithId[2], id: h2WithId[1] }); continue; }
    if (h3WithId) { blocks.push({ kind: "h3", text: h3WithId[2], id: h3WithId[1] }); continue; }
    if (h3Plain) { blocks.push({ kind: "h3", text: h3Plain[1], id: headingId(h3Plain[1], new Set()) }); continue; }
    if (h2Plain) { blocks.push({ kind: "h2", text: h2Plain[1], id: headingId(h2Plain[1], new Set()) }); continue; }

    // quote
    if (line.startsWith(">")) {
      blocks.push({ kind: "quote", parts: parseInline(line.replace(/^>\s?/, "")) });
      continue;
    }

    // image
    const img = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (img) {
      blocks.push({ kind: "image", url: img[2], caption: img[1] });
      continue;
    }

    // table
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        // ردیف جداساز را رد کن
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) rows.push(cells);
        i++;
      }
      i--;
      if (rows.length >= 2) {
        blocks.push({ kind: "table", head: rows[0], rows: rows.slice(1) });
      } else if (rows.length === 1) {
        blocks.push({ kind: "table", head: rows[0], rows: [] });
      }
      continue;
    }

    // list
    if (line.startsWith("- ") || line.startsWith("• ")) {
      list.push(line.replace(/^[-•]\s*/, ""));
      continue;
    }

    para.push(line);
  }
  flushPara(); flushList();
  return blocks;
}

const CACHE_LIMIT = 200;
const blockCache = new Map<string, { toc: TocItem[]; blocks: ArticleBlock[] }>();

/** parse کامل با کش (فراخوانی‌های مکرر SSR/ISR) */
export function parseArticle(content: string): { toc: TocItem[]; blocks: ArticleBlock[] } {
  const cached = blockCache.get(content);
  if (cached) return cached;
  const { toc, body } = extractToc(content);
  const result = { toc, blocks: parseBlocks(body) };
  if (blockCache.size >= CACHE_LIMIT) blockCache.clear();
  blockCache.set(content, result);
  return result;
}

// ─────────────── helpers ───────────────

export function articleWordCount(content: string): number {
  return content.trim().split(/\s+/).filter(Boolean).length;
}

/** زمان مطالعه: بر پایه ~۲۲۰ کلمه در دقیقه (فارسی)، حداقل ۱ دقیقه */
export function readingMinutes(content: string): number {
  return Math.max(1, Math.round(articleWordCount(content) / 220));
}
