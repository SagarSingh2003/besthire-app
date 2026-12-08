import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeHtmlEntities,
  extractLinks,
  extractUrls,
  htmlToText,
} from "../src/sources/html-text.js";

const article = readFileSync(
  new URL("./fixtures/articles/inc42-growwly.html", import.meta.url),
  "utf8",
);

describe("htmlToText", () => {
  it("keeps the article body and drops markup, scripts and boilerplate", () => {
    const text = htmlToText(article);
    expect(text).toContain("Growwly, a sales analytics startup");
    expect(text).toContain("Meera Iyer and Ravi Shah");
    // <article> wins over nav/footer/head.
    expect(text).not.toContain("Copyright");
    expect(text).not.toContain("window.dataLayer");
    expect(text).not.toContain("<p>");
    expect(text).not.toContain("&amp;");
  });

  it("decodes named and numeric entities", () => {
    expect(decodeHtmlEntities("AT&amp;T &mdash; &#36;5 &#x20B9; &copy;")).toBe("AT&T — $5 ₹ ©");
  });
});

describe("link extraction", () => {
  it("resolves relative links and keeps anchors as text", () => {
    const links = extractLinks(article, "https://inc42.com/buzz/growwly-secures-5-mn/");
    expect(links.some((l) => l.url === "https://growwly.com/" && l.anchor === "Growwly")).toBe(
      true,
    );
    expect(links.some((l) => l.url.includes("linkedin.com/company/growwly"))).toBe(true);
    expect(links.some((l) => l.url === "https://inc42.com/")).toBe(true);
  });

  it("extracts bare URLs from plain text", () => {
    expect(extractUrls("see https://acme.com and http://b.io/x.")).toEqual([
      "https://acme.com",
      "http://b.io/x",
    ]);
  });
});
