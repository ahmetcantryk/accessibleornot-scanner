import { gunzipSync } from 'node:zlib';
import type { APIRequestContext } from 'playwright';
import {
  MAX_CHILD_SITEMAPS,
  MAX_SITEMAP_BYTES,
  MAX_SITEMAP_URLS,
  MAX_URLS_PER_SITEMAP,
  SITEMAP_REQUEST_TIMEOUT_MS,
  SITEMAP_TOTAL_BUDGET_MS,
} from './config.js';
import { errorMessage } from './log.js';
import type { Throttle } from './politeness.js';
import { parseRobots } from './robots-parser.js';
import { safeGet } from './safe-request.js';
import { canonicalize, isSameSite } from './select.js';

/**
 * Sitemap keşfi: robots.txt `Sitemap:` satırları; bunlar sayfa vermezse /sitemap.xml ve /sitemap_index.xml.
 * Sitemap index izlenir (en çok 5 alt sitemap), en çok 2000 sayfa URL'si; yalnız aynı site, robots.txt'e uyulur,
 * istek başına 5 sn, toplam 15 sn. Hız sınırı taramayla ortaktır (fetcher throttle'dan geçer).
 * XML ayrıştırıcı bağımlılığı yok: <loc> değerleri düzenli ifadeyle okunur (sitemaps.org 0.9 basit yapı).
 */

export interface SitemapResponse {
  readonly status: number;
  /** Yönlendirmeler sonrası son URL. */
  readonly url: string;
  readonly contentType: string;
  readonly body: Buffer;
}

/** Ağ hatasında hata fırlatır; HTTP hata durumları yanıt olarak döner. */
export type SitemapFetcher = (url: string, timeoutMs: number) => Promise<SitemapResponse>;

export interface SitemapDeps {
  readonly fetch: SitemapFetcher;
  readonly isAllowed: (url: string) => boolean;
  /** Önceden okunmuş robots.txt Sitemap satırları; verilmezse robots.txt bir kez daha okunur. */
  readonly robotsSitemaps?: readonly string[];
  readonly now?: () => number;
}

export interface SitemapLimits {
  readonly budgetMs: number;
  readonly requestTimeoutMs: number;
  readonly maxChildSitemaps: number;
  readonly maxUrls: number;
  readonly maxUrlsPerSitemap: number;
  readonly maxBytes: number;
}

export const DEFAULT_SITEMAP_LIMITS: SitemapLimits = {
  budgetMs: SITEMAP_TOTAL_BUDGET_MS,
  requestTimeoutMs: SITEMAP_REQUEST_TIMEOUT_MS,
  maxChildSitemaps: MAX_CHILD_SITEMAPS,
  maxUrls: MAX_SITEMAP_URLS,
  maxUrlsPerSitemap: MAX_URLS_PER_SITEMAP,
  maxBytes: MAX_SITEMAP_BYTES,
};

export interface SitemapSkips {
  /** robots.txt'in yasakladığı sayfa ya da sitemap URL'si. */
  readonly robots: number;
  /** Başka alan adına ait sayfa ya da sitemap. */
  readonly offOrigin: number;
  /** URL kotası (dosya başına ya da toplam) dolduğu için alınmayan sayfa. */
  readonly urlCap: number;
  /** Alt sitemap kotası dolduğu için okunmayan alt sitemap. */
  readonly childCap: number;
  /** Okunamayan/geçersiz sitemap dosyası (HTTP hatası, HTML, boyut, ağ hatası). */
  readonly unreadable: number;
}

export interface SitemapResult {
  /** Aynı site, robots izinli, tekil sayfa URL'leri (sorgu/hash atılmış). */
  readonly urls: readonly string[];
  readonly sitemapsRead: readonly string[];
  readonly declaredInRobots: number;
  readonly skipped: SitemapSkips;
  readonly requests: number;
  readonly durationMs: number;
  readonly budgetHit: boolean;
  readonly notes: readonly string[];
}

export type ParsedSitemap =
  | { readonly type: 'index'; readonly locs: readonly string[] }
  | { readonly type: 'urlset'; readonly locs: readonly string[] }
  | { readonly type: 'text'; readonly locs: readonly string[] }
  | { readonly type: 'invalid'; readonly locs: readonly string[] };

const XML_ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const decodeEntities = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m] ?? m);
const LOC_RE = /<(?:[a-z0-9]+:)?loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/(?:[a-z0-9]+:)?loc>/gi;

function extractLocs(xml: string, container: 'sitemap' | 'url'): string[] {
  // Yalnız doğrudan <url>/<sitemap> öğesindeki <loc>: image:loc / video:loc gibi ek alanlar alınmaz.
  const blockRe = new RegExp(`<(?:[a-z0-9]+:)?${container}[\\s>][\\s\\S]*?<\\/(?:[a-z0-9]+:)?${container}>`, 'gi');
  const locs: string[] = [];
  for (const block of xml.match(blockRe) ?? []) {
    const withoutExtensions = block.replace(/<(image|video|news|xhtml):[\s\S]*?<\/\1:[a-z]+>/gi, '');
    const first = [...withoutExtensions.matchAll(LOC_RE)][0]?.[1];
    if (first) locs.push(decodeEntities(first));
  }
  return locs;
}

/** Sitemap gövdesini sınıflar: sitemap index, urlset, düz metin (satır başına URL) ya da geçersiz (ör. HTML yumuşak 404). */
export function parseSitemap(body: string): ParsedSitemap {
  const text = body.replace(/^\uFEFF/, '').trim();
  if (/<(?:[a-z0-9]+:)?sitemapindex[\s>]/i.test(text)) return { type: 'index', locs: extractLocs(text, 'sitemap') };
  if (/<(?:[a-z0-9]+:)?urlset[\s>]/i.test(text)) return { type: 'urlset', locs: extractLocs(text, 'url') };
  if (text.startsWith('<')) return { type: 'invalid', locs: [] };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const urls = lines.filter((l) => /^https?:\/\/\S+$/i.test(l));
  return urls.length > 0 && urls.length === lines.length ? { type: 'text', locs: urls } : { type: 'invalid', locs: [] };
}

/** gzip sihirli baytı (1f 8b) varsa açar; boyut sınırını aşan ya da bozuk gövdede null. */
export function decodeSitemapBody(body: Buffer, maxBytes: number): string | null {
  if (body.length > maxBytes) return null;
  if (body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b) {
    try {
      return gunzipSync(body, { maxOutputLength: maxBytes }).toString('utf8');
    } catch {
      return null;
    }
  }
  return body.toString('utf8');
}

/** Alt sitemap sırası: sayfa/içerik/ürün/kategori önce; etiket/yazar/görsel/video en sona (5'lik kota çeşitliliğe gitsin). */
export function rankChildSitemaps(urls: readonly string[]): string[] {
  const score = (u: string): number => {
    const name = u.toLowerCase();
    if (/(image|video|media|tag|etiket|author|yazar|attachment|archive|arsiv)/.test(name)) return 5;
    if (/(page|sayfa|static|statik|pages)/.test(name)) return 0;
    if (/(post|blog|news|haber|article|makale)/.test(name)) return 1;
    if (/(product|urun|item)/.test(name)) return 2;
    if (/(categor|kategori|collection|koleksiyon)/.test(name)) return 3;
    return 4;
  };
  return urls.map((u, i) => ({ u, i, s: score(u) })).toSorted((a, b) => a.s - b.s || a.i - b.i).map((x) => x.u);
}

const FALLBACK_PATHS = ['/sitemap.xml', '/sitemap_index.xml'] as const;

interface MutableSkips {
  robots: number;
  offOrigin: number;
  urlCap: number;
  childCap: number;
  unreadable: number;
}

interface QueueItem {
  readonly url: string;
  readonly child: boolean;
}

interface Run {
  readonly origin: URL;
  readonly deps: SitemapDeps;
  readonly limits: SitemapLimits;
  readonly deadline: number;
  readonly now: () => number;
  readonly urls: Set<string>;
  readonly tried: Set<string>;
  readonly read: string[];
  readonly notes: string[];
  readonly skips: MutableSkips;
  readonly queue: QueueItem[];
  requests: number;
  childrenQueued: number;
  budgetHit: boolean;
}

const remaining = (run: Run): number => run.deadline - run.now();

async function fetchWithin(run: Run, url: string): Promise<SitemapResponse | null> {
  const timeout = Math.min(run.limits.requestTimeoutMs, remaining(run));
  run.requests += 1;
  try {
    return await run.deps.fetch(url, Math.max(1, timeout));
  } catch (err) {
    run.notes.push(`${url}: istek hatası (${errorMessage(err)})`);
    return null;
  }
}

async function robotsSitemaps(run: Run): Promise<readonly string[]> {
  if (run.deps.robotsSitemaps) return run.deps.robotsSitemaps;
  const robotsUrl = new URL('/robots.txt', run.origin).toString();
  const res = await fetchWithin(run, robotsUrl);
  if (!res || res.status !== 200 || res.contentType.includes('text/html')) return [];
  return parseRobots(robotsUrl, res.body.toString('utf8')).getSitemaps();
}

function addPageUrls(run: Run, locs: readonly string[]): number {
  let added = 0;
  for (const loc of locs) {
    const url = canonicalize(loc, run.origin);
    if (!url) {
      run.skips.offOrigin += 1;
      continue;
    }
    // www. farkı aynı site sayılır; anahtar kökenin host adıyla yazılır ki linklerle aynı sayfa iki kez sayılmasın.
    const key = new URL(url.pathname, run.origin).toString();
    if (run.urls.has(key)) continue;
    if (!run.deps.isAllowed(key)) {
      run.skips.robots += 1;
      continue;
    }
    if (added >= run.limits.maxUrlsPerSitemap || run.urls.size >= run.limits.maxUrls) {
      run.skips.urlCap += 1;
      continue;
    }
    run.urls.add(key);
    added += 1;
  }
  return added;
}

function enqueueChildren(run: Run, locs: readonly string[]): void {
  for (const loc of rankChildSitemaps(locs)) {
    const url = safeUrl(loc);
    if (!url || !isSameSite(url, run.origin)) {
      run.skips.offOrigin += 1;
      continue;
    }
    if (run.tried.has(url.toString())) continue;
    if (run.childrenQueued >= run.limits.maxChildSitemaps) {
      run.skips.childCap += 1;
      continue;
    }
    run.childrenQueued += 1;
    run.queue.push({ url: url.toString(), child: true });
  }
}

const safeUrl = (s: string): URL | null => {
  try {
    return new URL(s);
  } catch {
    return null;
  }
};

async function readOne(run: Run, item: QueueItem): Promise<void> {
  run.tried.add(item.url);
  if (!run.deps.isAllowed(item.url)) {
    run.skips.robots += 1;
    run.notes.push(`${item.url}: robots.txt ile yasak, okunmadı`);
    return;
  }
  const res = await fetchWithin(run, item.url);
  const unreadable = (why: string): void => {
    run.skips.unreadable += 1;
    run.notes.push(`${item.url}: ${why}`);
  };
  if (!res) {
    run.skips.unreadable += 1;
    return;
  }
  if (res.status !== 200) return unreadable(`HTTP ${res.status}`);
  const final = safeUrl(res.url);
  if (!final || !isSameSite(final, run.origin)) return unreadable(`başka siteye yönlendi (${res.url})`);
  const text = decodeSitemapBody(res.body, run.limits.maxBytes);
  if (text === null) return unreadable('boyut sınırı aşıldı ya da gzip açılamadı');
  const parsed = parseSitemap(text);
  if (parsed.type === 'invalid') return unreadable(`sitemap değil (${res.contentType || 'tip yok'})`);
  run.read.push(item.url);
  if (parsed.type === 'index') {
    enqueueChildren(run, parsed.locs);
    run.notes.push(`${item.url}: sitemap index, ${parsed.locs.length} alt sitemap`);
    return;
  }
  const added = addPageUrls(run, parsed.locs);
  run.notes.push(`${item.url}: ${parsed.locs.length} URL, ${added} yeni`);
}

/** Kuyruğu bütçe bitene ya da boşalana kadar işler. Her istekte en az ~1 sn (hız sınırı) gider; 1 sn kalmadıysa durur. */
async function drain(run: Run): Promise<void> {
  while (run.queue.length > 0) {
    if (remaining(run) < 1_000) {
      run.budgetHit = true;
      run.notes.push(`Sitemap süre bütçesi (${Math.round(run.limits.budgetMs / 1000)} sn) doldu; ${run.queue.length} sitemap okunmadı`);
      return;
    }
    const item = run.queue.shift();
    if (item) await readOne(run, item);
  }
}

export async function discoverSitemaps(originInput: string | URL, deps: SitemapDeps, limits: SitemapLimits = DEFAULT_SITEMAP_LIMITS): Promise<SitemapResult> {
  const now = deps.now ?? Date.now;
  const origin = new URL(new URL(originInput).origin);
  const startedAt = now();
  const run: Run = {
    origin, deps, limits, now, deadline: startedAt + limits.budgetMs,
    urls: new Set(), tried: new Set(), read: [], notes: [], queue: [],
    skips: { robots: 0, offOrigin: 0, urlCap: 0, childCap: 0, unreadable: 0 },
    requests: 0, childrenQueued: 0, budgetHit: false,
  };
  const declared = limits.budgetMs >= 1_000 ? await robotsSitemaps(run) : [];
  const sameSite = declared.map(safeUrl).filter((u): u is URL => u !== null && isSameSite(u, origin));
  run.skips.offOrigin += declared.length - sameSite.length;
  run.queue.push(...[...new Set(sameSite.map((u) => u.toString()))].map((url) => ({ url, child: false })));
  await drain(run);
  // robots.txt sitemap bildirmedi ya da bildirilenler sayfa vermedi: yaygın konumlar sırayla, sayfa bulunana kadar denenir.
  for (const path of FALLBACK_PATHS) {
    const url = new URL(path, origin).toString();
    if (run.urls.size > 0 || run.budgetHit || run.tried.has(url)) continue;
    run.queue.push({ url, child: false });
    await drain(run);
  }
  if (limits.budgetMs < 1_000) run.notes.push('Sitemap keşfi için süre kalmadı');
  return {
    urls: [...run.urls],
    sitemapsRead: run.read,
    declaredInRobots: declared.length,
    skipped: { ...run.skips },
    requests: run.requests,
    durationMs: now() - startedAt,
    budgetHit: run.budgetHit || limits.budgetMs < 1_000,
    notes: run.notes,
  };
}

/** Gerçek ağ: hız sınırından geçer, SSRF bekçili GET (safeGet) kullanır. */
export function playwrightSitemapFetcher(request: APIRequestContext, throttle: Throttle): SitemapFetcher {
  return async (url, timeoutMs) => {
    await throttle.wait();
    const res = await safeGet(request, url, { timeout: timeoutMs });
    return { status: res.status(), url: res.url(), contentType: res.headers()['content-type'] ?? '', body: res.status() === 200 ? await res.body() : Buffer.alloc(0) };
  };
}
