import { Actor, log } from "apify";
import { z } from "zod";
import {
  classifyHttpResult,
  extractLinksFromHtml,
  normalizeCheckUrl,
  type LinkCheckRecord,
} from "./checker.js";

const InputSchema = z.object({
  startUrls: z.array(z.string().min(1)).min(1, "Provide at least one start URL."),
  maxPages: z.number().int().min(1).max(200).default(25),
  checkExternalLinks: z.boolean().default(true),
  onlyBrokenOrRedirected: z.boolean().default(false),
  maxConcurrency: z.number().int().min(1).max(20).default(10),
  timeoutMs: z.number().int().min(2000).max(30000).default(10000),
});

interface StatusResult {
  ok: boolean;
  httpCode: number;
  finalUrl: string;
  html: string;
}

async function fetchUrlWithStatus(
  url: string,
  timeoutMs: number,
  readHtml: boolean
): Promise<StatusResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: readHtml ? "GET" : "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; KoopeXLinkChecker/1.0; +https://apify.com)",
      },
    });

    if (!readHtml && (response.status === 405 || response.status === 403)) {
      const getResp = await fetch(url, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; KoopeXLinkChecker/1.0; +https://apify.com)",
        },
      });
      return {
        ok: getResp.ok,
        httpCode: getResp.status,
        finalUrl: getResp.url || url,
        html: "",
      };
    }

    const contentType = response.headers.get("content-type") || "";
    const html =
      readHtml && (contentType.includes("text/html") || contentType.includes("application/xhtml"))
        ? await response.text()
        : "";

    return {
      ok: response.ok,
      httpCode: response.status,
      finalUrl: response.url || url,
      html,
    };
  } catch {
    return { ok: false, httpCode: 0, finalUrl: url, html: "" };
  } finally {
    clearTimeout(timer);
  }
}

await Actor.init();

try {
  const rawInput = await Actor.getInput();
  const parsed = InputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Error(`Invalid input: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }

  const {
    startUrls,
    maxPages,
    checkExternalLinks,
    onlyBrokenOrRedirected,
    maxConcurrency,
    timeoutMs,
  } = parsed.data;

  const pageQueue: string[] = [];
  const visitedPages = new Set<string>();
  const linkStatusCache = new Map<string, StatusResult>();

  for (const raw of startUrls) {
    const normalized = normalizeCheckUrl(raw);
    if (normalized && !visitedPages.has(normalized)) {
      visitedPages.add(normalized);
      pageQueue.push(normalized);
    }
  }

  if (pageQueue.length === 0) {
    throw new Error("No valid HTTP/HTTPS start URLs provided.");
  }

  let pagesCrawled = 0;
  let recordsWritten = 0;

  while (pageQueue.length > 0 && pagesCrawled < maxPages) {
    const currentPageUrl = pageQueue.shift();
    if (!currentPageUrl) break;

    const pageRes = await fetchUrlWithStatus(currentPageUrl, timeoutMs, true);
    pagesCrawled += 1;

    if (!pageRes.ok || !pageRes.html) {
      log.warning(`Could not read HTML from ${currentPageUrl} (HTTP ${pageRes.httpCode})`);
      continue;
    }

    const extracted = extractLinksFromHtml(pageRes.finalUrl, pageRes.html);
    const linksToCheck = extracted.filter((item) => checkExternalLinks || !item.isExternal);

    for (const link of linksToCheck) {
      if (!link.isExternal && !visitedPages.has(link.targetUrl) && visitedPages.size < maxPages) {
        visitedPages.add(link.targetUrl);
        pageQueue.push(link.targetUrl);
      }
    }

    const pageRecords: LinkCheckRecord[] = [];
    for (let i = 0; i < linksToCheck.length; i += maxConcurrency) {
      const batch = linksToCheck.slice(i, i + maxConcurrency);
      const batchResults = await Promise.all(
        batch.map(async (link) => {
          let cached = linkStatusCache.get(link.targetUrl);
          if (!cached) {
            cached = await fetchUrlWithStatus(link.targetUrl, timeoutMs, false);
            linkStatusCache.set(link.targetUrl, cached);
          }

          const classified = classifyHttpResult({
            requestedUrl: link.targetUrl,
            finalUrl: cached.finalUrl,
            httpCode: cached.httpCode,
            ok: cached.ok,
          });

          if (onlyBrokenOrRedirected && classified.status === "OK") {
            return null;
          }

          return {
            sourcePageUrl: pageRes.finalUrl,
            targetUrl: link.targetUrl,
            anchorText: link.anchorText,
            isExternal: link.isExternal,
            status: classified.status,
            httpCode: cached.httpCode,
            redirectedTo: classified.redirectedTo,
            checkedAt: new Date().toISOString(),
          } satisfies LinkCheckRecord;
        })
      );

      for (const rec of batchResults) {
        if (rec) pageRecords.push(rec);
      }
    }

    if (pageRecords.length > 0) {
      await Actor.pushData(pageRecords);
      recordsWritten += pageRecords.length;
    }
  }

  log.info(`Completed. Pages crawled: ${pagesCrawled}, Link records saved: ${recordsWritten}`);
} finally {
  await Actor.exit();
}
