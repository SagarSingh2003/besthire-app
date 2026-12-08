// HTML -> readable text plus link extraction. No DOM dependency: feeds and
// article pages only need tag stripping, entity decoding and whitespace
// collapsing.

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

/** Strips scripts/styles, prefers <article>/<main>, decodes entities. */
export function htmlToText(html: string): string {
  let content = html.replace(/<!--[\s\S]*?-->/g, " ");
  content = content.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ");

  const article = content.match(/<article\b[\s\S]*?<\/article>/i)?.[0];
  const main = content.match(/<main\b[\s\S]*?<\/main>/i)?.[0];
  if (article) content = article;
  else if (main) content = main;

  content = content.replace(/<br\s*\/?>/gi, "\n");
  content = content.replace(/<\/(p|div|section|li|h[1-6]|tr|blockquote|figure)>/gi, "\n");
  content = content.replace(/<[^>]+>/g, " ");
  content = decodeHtmlEntities(content);

  return content
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ExtractedLink {
  url: string;
  anchor: string;
}

/** Absolute links found in an HTML page, resolved against its URL. */
export function extractLinks(html: string, baseUrl: string): ExtractedLink[] {
  const links: ExtractedLink[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = (match[1] ?? "").match(/href=["']([^"']+)["']/i)?.[1];
    if (!href || href.startsWith("#") || href.startsWith("mailto:")) continue;
    try {
      links.push({
        url: new URL(decodeHtmlEntities(href), baseUrl).toString(),
        anchor: htmlToText(match[2] ?? ""),
      });
    } catch {
      // malformed href: ignore
    }
  }
  return links;
}

/** Bare URLs in plain text (trailing sentence punctuation is not part of them). */
export function extractUrls(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)].map((match) =>
    match[0].replace(/[.,;:!?]+$/, ""),
  );
}
