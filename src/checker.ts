import * as cheerio from "cheerio";

export interface ExtractedLink {
  targetUrl: string;
  anchorText: string;
  isExternal: boolean;
}

export interface LinkCheckRecord {
  sourcePageUrl: string;
  targetUrl: string;
  anchorText: string;
  isExternal: boolean;
  status: "OK" | "REDIRECTED" | "BROKEN";
  httpCode: number;
  redirectedTo: string | null;
  checkedAt: string;
}

export function normalizeCheckUrl(rawUrl: string, baseUrl?: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (/^(mailto:|tel:|javascript:|data:)/i.test(trimmed)) return null;
  if (!baseUrl && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  try {
    const resolved = baseUrl
      ? new URL(trimmed, baseUrl)
      : new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    resolved.hash = "";
    return resolved.toString();
  } catch {
    return null;
  }
}

export function extractLinksFromHtml(pageUrl: string, html: string): ExtractedLink[] {
  const $ = cheerio.load(html);
  const pageHost = new URL(pageUrl).hostname.replace(/^www\./, "");
  const seen = new Set<string>();
  const links: ExtractedLink[] = [];

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href) return;
    const normalized = normalizeCheckUrl(href, pageUrl);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);

    const targetHost = new URL(normalized).hostname.replace(/^www\./, "");
    const anchorText = $(el).text().replace(/\s+/g, " ").trim().slice(0, 120) || "[no anchor text]";
    links.push({
      targetUrl: normalized,
      anchorText,
      isExternal: targetHost !== pageHost,
    });
  });

  return links;
}

export function classifyHttpResult(params: {
  requestedUrl: string;
  finalUrl: string;
  httpCode: number;
  ok: boolean;
}): { status: "OK" | "REDIRECTED" | "BROKEN"; redirectedTo: string | null } {
  const { requestedUrl, finalUrl, httpCode, ok } = params;
  if (!ok || httpCode === 0 || httpCode >= 400) {
    return { status: "BROKEN", redirectedTo: null };
  }
  const cleanReq = requestedUrl.replace(/\/+$/, "");
  const cleanFinal = finalUrl.replace(/\/+$/, "");
  if (cleanReq !== cleanFinal) {
    return { status: "REDIRECTED", redirectedTo: finalUrl };
  }
  return { status: "OK", redirectedTo: null };
}
