import { net } from 'electron';

/**
 * Web search + page fetching for the AI assistant.
 *
 * The search provider is Bing's HTML results page, scraped in the main process
 * (via Electron's `net`, which follows redirects and is not subject to CORS or
 * the renderer CSP). It needs no API key, so the feature works with just the
 * DeepSeek key. The parser is deliberately defensive: if Bing changes its
 * markup and we can't extract results, we return a clean error instead of
 * throwing garbage at the model.
 */

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export type WebSearchOutcome =
  | { ok: true; results: WebSearchResult[] }
  | { ok: false; error: string };

export type WebFetchOutcome =
  | { ok: true; url: string; title: string; text: string }
  | { ok: false; error: string };

/** Fetches a URL and returns the final status code plus the raw body text. */
function httpGet(
  url: string,
  timeoutMs = 15000
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    let request: Electron.ClientRequest;
    try {
      request = net.request({ method: 'GET', url, redirect: 'follow' });
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Invalid request URL.'));
      return;
    }

    request.setHeader('User-Agent', BROWSER_USER_AGENT);
    request.setHeader(
      'Accept',
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    );
    request.setHeader('Accept-Language', 'en-US,en;q=0.9');

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        request.abort();
      } catch {
        /* ignore */
      }
      reject(new Error('Request timed out.'));
    }, timeoutMs);

    request.on('response', (response) => {
      const status = response.statusCode;
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
      });
      response.on('error', (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });

    request.on('error', (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    try {
      request.end();
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Request failed to start.'));
    }
  });
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number.parseInt(code, 10);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => {
      const n = Number.parseInt(code, 16);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : '';
    });
}

function stripTags(text: string): string {
  return text.replace(/<[^>]*>/g, ' ');
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Bing wraps result URLs in a `/ck/a?...&u=<encoded>&...` redirect. The `u`
 * value is `a1` + base64 of the destination (with padding stripped).
 */
function bingRedirectToUrl(href: string): string {
  try {
    const parsed = new URL(href);
    if (!parsed.pathname.includes('/ck/a')) return href;
    const enc = parsed.searchParams.get('u');
    if (!enc) return href;
    const body = enc.startsWith('a1') ? enc.slice(2) : enc;
    const padded = body + '='.repeat((4 - (body.length % 4)) % 4);
    const decoded = Buffer.from(padded, 'base64').toString('utf8');
    if (/^https?:\/\//i.test(decoded)) return decoded;
  } catch {
    /* fall through */
  }
  return href;
}

function parseBingResults(html: string, maxResults: number): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const chunks = html.split('<li class="b_algo"');

  for (let i = 1; i < chunks.length && results.length < maxResults; i += 1) {
    const block = chunks[i];

    const link = /<h2[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!link) continue;

    const rawHref = decodeHtmlEntities(link[1]);
    const title = collapseWhitespace(stripTags(decodeHtmlEntities(link[2])));
    const url = bingRedirectToUrl(rawHref);
    if (!title && !url) continue;

    let snippet = '';
    const p = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    if (p) {
      snippet = collapseWhitespace(stripTags(decodeHtmlEntities(p[1])));
    } else {
      const caption = /class="b_caption"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
      if (caption) {
        snippet = collapseWhitespace(stripTags(decodeHtmlEntities(caption[1])));
      }
    }

    results.push({
      title: title || url,
      url,
      snippet: snippet.slice(0, 500),
    });
  }

  return results;
}

/** Runs a web search and returns up to `maxResults` results. */
export async function searchWeb(
  query: string,
  maxResults = 5
): Promise<WebSearchOutcome> {
  const limit = Math.max(1, Math.min(10, Math.trunc(maxResults) || 5));
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${limit + 2}&setlang=en`;

  let html: string;
  try {
    const res = await httpGet(url);
    if (res.status !== 200) {
      return { ok: false, error: `Search request failed (HTTP ${res.status}).` };
    }
    html = res.body;
  } catch (err) {
    return {
      ok: false,
      error: `Search request failed: ${err instanceof Error ? err.message : 'network error'}.`,
    };
  }

  const results = parseBingResults(html, limit);
  if (results.length === 0) {
    return { ok: false, error: 'No search results were found (or the provider changed its layout).' };
  }
  return { ok: true, results };
}

/** Extracts readable text from a web page so the model can "browse" a URL. */
export async function fetchPageText(
  url: string,
  maxChars = 6000
): Promise<WebFetchOutcome> {
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: 'Only http(s) URLs can be fetched.' };
  }

  let html: string;
  try {
    const res = await httpGet(url);
    if (res.status !== 200) {
      return { ok: false, error: `Page request failed (HTTP ${res.status}).` };
    }
    html = res.body;
  } catch (err) {
    return {
      ok: false,
      error: `Page request failed: ${err instanceof Error ? err.message : 'network error'}.`,
    };
  }

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = collapseWhitespace(
    stripTags(decodeHtmlEntities(titleMatch ? titleMatch[1] : ''))
  );

  // Drop non-content blocks before stripping tags.
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  const text = collapseWhitespace(stripTags(decodeHtmlEntities(withoutScripts)));
  if (text === '' && title === '') {
    return { ok: false, error: 'No readable text was found on that page.' };
  }

  return { ok: true, url, title, text: text.slice(0, maxChars) };
}
