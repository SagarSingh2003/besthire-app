import { pathToFileURL } from "node:url";
import { AppError } from "./errors";

/**
 * Secure PDF text extraction.
 *
 * Resumes are untrusted input. PDFs can hide text from humans while still
 * exposing it to LLMs (white-on-white, 1px fonts, text outside the page box,
 * zero-width/bidi characters). We only ever hand *sanitized visible* text to
 * the model, and report what was stripped so the UI can warn the candidate.
 *
 * Note: fill color is the one signal text extraction alone cannot see; we
 * inspect the page operator list for near-white glyphs and flag it.
 */

export interface PdfAnalysis {
  text: string;
  pages: number;
  totalPages: number;
  charCount: number;
  truncated: boolean;
  warnings: {
    hiddenTextDetected: boolean;
    suspiciousWhiteText: boolean;
    excludedSpans: number;
    zeroWidthChars: number;
  };
}

const MAX_PAGES = 10;
const MAX_CHARS = 30_000;

interface UnpdfModule {
  getDocumentProxy(data: Uint8Array, parameters?: Record<string, unknown>): Promise<any>;
  getResolvedPDFJS(): Promise<any>;
}

// unpdf is ESM-only while this backend compiles to CommonJS. A static import
// becomes require(), which runtimes without require(esm) support (e.g. Vercel's
// Node) reject with ERR_REQUIRE_ESM. A real dynamic import() works everywhere:
// - require.resolve keeps the dependency statically traceable for bundlers,
// - new Function keeps tsc from rewriting import() into require().
function loadUnpdf(): Promise<UnpdfModule> {
  const url = pathToFileURL(require.resolve("unpdf")).href;
  const importEsm = new Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<UnpdfModule>;
  return importEsm(url);
}

export function isPdf(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function analyzePdf(buffer: Buffer): Promise<PdfAnalysis> {
  if (!isPdf(buffer)) throw new AppError(400, "Uploaded file is not a PDF");

  // unpdf bundles a serverless-safe build of pdf.js - no worker or DOM needed.
  // getResolvedPDFJS() gives us the underlying pdf.js module (OPS constants).
  const { getDocumentProxy, getResolvedPDFJS } = await loadUnpdf();
  const pdfjs: any = await getResolvedPDFJS();

  let doc: any;
  try {
    doc = await getDocumentProxy(new Uint8Array(buffer), {
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
    });
  } catch {
    throw new AppError(400, "Could not read this PDF");
  }

  const pagesToRead = Math.min(doc.numPages, MAX_PAGES);
  const parts: string[] = [];
  let excludedSpans = 0;
  let suspiciousWhiteText = false;

  try {
    for (let pageNo = 1; pageNo <= pagesToRead; pageNo++) {
      const page = await doc.getPage(pageNo);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const line: string[] = [];

      for (const item of content.items) {
        if (!("str" in item)) continue;
        const str = String(item.str ?? "");
        if (!str.trim()) continue;
        const tr: number[] = item.transform ?? [1, 0, 0, 1, 0, 0];
        const fontSize = Math.hypot(tr[2] ?? 0, tr[3] ?? 0) || Math.abs(tr[3] ?? 0);
        const x = tr[4] ?? 0;
        const y = tr[5] ?? 0;
        const outside = x < -5 || y < -5 || x > viewport.width + 5 || y > viewport.height + 5;
        if (fontSize < 4 || outside) {
          excludedSpans++;
          continue;
        }
        line.push(str);
      }
      parts.push(line.join(" "));

      // Near-white text on a white page is invisible to humans but happens after
      // this point in the content stream; count glyphs drawn in near-white fill.
      try {
        const ops = await page.getOperatorList();
        const OPS = pdfjs.OPS;
        let fill: number[] = [0, 0, 0];
        let whiteGlyphs = 0;
        let totalGlyphs = 0;
        for (let i = 0; i < ops.fnArray.length; i++) {
          const fn = ops.fnArray[i];
          if (fn === OPS.setFillRGBColor) {
            fill = ops.argsArray[i] as number[];
          } else if (fn === OPS.showText) {
            const glyphs = (ops.argsArray[i]?.[0] ?? []) as unknown[];
            totalGlyphs += glyphs.length;
            if (fill.length >= 3 && fill.every((c) => c >= 225)) whiteGlyphs += glyphs.length;
          }
        }
        if (totalGlyphs > 0 && whiteGlyphs / totalGlyphs > 0.02) suspiciousWhiteText = true;
      } catch {
        // operator list is best-effort; text extraction above still works
      }
    }
  } finally {
    // unpdf's proxy exposes no destroy(); release the doc via its loading task.
    await (doc.loadingTask?.destroy?.() ?? doc.cleanup?.() ?? Promise.resolve()).catch(
      () => undefined,
    );
  }

  let text = parts.join("\n");
  const zeroWidthChars =
    text.match(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g)?.length ?? 0;
  text = text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const truncated = text.length > MAX_CHARS;
  if (truncated) text = text.slice(0, MAX_CHARS);

  return {
    text,
    pages: pagesToRead,
    totalPages: doc.numPages,
    charCount: text.length,
    truncated,
    warnings: {
      hiddenTextDetected: excludedSpans > 0 || zeroWidthChars > 0 || suspiciousWhiteText,
      suspiciousWhiteText,
      excludedSpans,
      zeroWidthChars,
    },
  };
}
