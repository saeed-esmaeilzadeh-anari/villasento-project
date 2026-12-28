/**
 * بدنه مقاله — رندر بلوک‌های پارس‌شده با تایپوگرافی مطالعه‌راحت فارسی.
 * Server-safe؛ جدول‌های ریسپانسیو، تصویر با کپشن، نقل‌قول و لینک داخلی.
 */

import Link from "next/link";
import type { ArticleBlock, InlinePart } from "@/lib/articleText";

function Inline({ parts }: { parts: InlinePart[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === "link") {
          // فقط لینک‌های داخلی سایت با <Link> رندر می‌شوند
          if (p.href.startsWith("/")) {
            return <Link key={i} href={p.href} className="text-primary font-bold underline decoration-primary/30 underline-offset-4 hover:decoration-primary">{p.text}</Link>;
          }
          return <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="text-primary font-bold underline decoration-primary/30 underline-offset-4 hover:decoration-primary">{p.text}</a>;
        }
        if (p.kind === "bold") return <strong key={i} className="font-black">{p.text}</strong>;
        return <span key={i}>{p.text}</span>;
      })}
    </>
  );
}

export function ArticleBody({ blocks }: { blocks: ArticleBlock[] }) {
  return (
    <div className="article-fa-body">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h2":
            return (
              <h2 key={i} id={b.id} className="scroll-mt-24 mt-10 mb-4 text-lg font-black leading-8 text-foreground md:text-xl">
                {b.text}
              </h2>
            );
          case "h3":
            return (
              <h3 key={i} id={b.id} className="scroll-mt-24 mt-7 mb-3 text-base font-extrabold leading-7 text-foreground/95">
                {b.text}
              </h3>
            );
          case "paragraph":
            return (
              <p key={i} className="mb-5 text-[15px] leading-9 text-foreground/90">
                <Inline parts={b.parts} />
              </p>
            );
          case "list":
            return (
              <ul key={i} className="mb-6 space-y-2 pr-5">
                {b.items.map((item, j) => (
                  <li key={j} className="relative text-[15px] leading-8 text-foreground/90 list-disc marker:text-primary/60">
                    <Inline parts={item} />
                  </li>
                ))}
              </ul>
            );
          case "quote":
            return (
              <blockquote key={i} className="mb-6 rounded-e-2xl rounded-s-sm border-e-4 border-primary/60 bg-primary/5 px-5 py-4 text-[15px] leading-8 text-foreground/85 italic">
                <Inline parts={b.parts} />
              </blockquote>
            );
          case "table":
            return (
              <div key={i} className="mb-6 overflow-x-auto rounded-2xl border">
                <table className="w-full min-w-[420px] text-right text-sm">
                  <thead>
                    <tr className="bg-muted/70">
                      {b.head.map((h, j) => (
                        <th key={j} className="whitespace-nowrap px-4 py-3 font-black text-foreground/90">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, j) => (
                      <tr key={j} className="border-t bg-card">
                        {row.map((c, k) => (
                          <td key={k} className="px-4 py-3 leading-7 text-foreground/85">{c}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "image":
            return (
              <figure key={i} className="mb-6">
                <img src={b.url} alt={b.caption || "تصویر مقاله"} loading="lazy" className="w-full rounded-2xl object-cover" />
                {b.caption && <figcaption className="mt-2 text-center text-xs text-muted-foreground">{b.caption}</figcaption>}
              </figure>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
