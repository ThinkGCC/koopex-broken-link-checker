import { describe, it, expect } from "vitest";
import { classifyHttpResult, extractLinksFromHtml, normalizeCheckUrl } from "./checker.js";

describe("normalizeCheckUrl", () => {
  it("resolves relative URLs and ignores mailto/hashes", () => {
    expect(normalizeCheckUrl("/about#team", "https://example.com/")).toBe(
      "https://example.com/about"
    );
    expect(normalizeCheckUrl("mailto:hi@example.com", "https://example.com/")).toBeNull();
  });
});

describe("extractLinksFromHtml & classifyHttpResult", () => {
  it("extracts internal and external links with anchor text", () => {
    const html = `
      <html><body>
        <a href="/pricing">Pricing Plans</a>
        <a href="https://apps.shopify.com/koopex-trust-badges">Shopify App</a>
      </body></html>
    `;
    const links = extractLinksFromHtml("https://koopex.io/", html);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      targetUrl: "https://koopex.io/pricing",
      anchorText: "Pricing Plans",
      isExternal: false,
    });
    expect(links[1]?.isExternal).toBe(true);
  });

  it("classifies OK, REDIRECTED, and BROKEN HTTP results", () => {
    expect(
      classifyHttpResult({
        requestedUrl: "https://example.com/a",
        finalUrl: "https://example.com/a",
        httpCode: 200,
        ok: true,
      }).status
    ).toBe("OK");

    expect(
      classifyHttpResult({
        requestedUrl: "https://example.com/old",
        finalUrl: "https://example.com/new",
        httpCode: 200,
        ok: true,
      })
    ).toEqual({ status: "REDIRECTED", redirectedTo: "https://example.com/new" });

    expect(
      classifyHttpResult({
        requestedUrl: "https://example.com/missing",
        finalUrl: "https://example.com/missing",
        httpCode: 404,
        ok: false,
      }).status
    ).toBe("BROKEN");
  });
});
