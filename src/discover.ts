import type { BrowserContext, Page } from 'playwright';
import { addToPool, countByKind, countVia, emptyPool, entriesOf, selectFromPool, type ClassifyContext, type Pool, type PoolInput } from './candidate-pool.js';
import { classifyKind, probePaths } from './classify.js';
import { UNLIMITED_BUDGET, type Budget } from './budget.js';
import {
  MAX_CATEGORY_HOPS,
  MAX_CONTENT_HOPS,
  MAX_PAGES_PER_TEMPLATE,
  MIN_PAGE_BUDGET_MS,
  PAGE_LOAD_MAX_MS,
  SITEMAP_BUDGET_SHARE,
  SITEMAP_TOTAL_BUDGET_MS,
} from './config.js';
import { dismissConsent } from './consent.js';
import type { DiscoveryCoverage, DiscoveryWithCoverage } from './coverage.js';
import { emptyKindCounts, kindToTemplate, type PageKind } from './page-kind.js';
import { collectSignals, detectSiteType, refineKind } from './page-signals.js';
import { loadPage } from './page-load.js';
import { safeGet } from './safe-request.js';
import { detectPlatform } from './platform.js';
import type { RobotsPolicy, Throttle } from './politeness.js';
import { canonicalize } from './select.js';
import { DEFAULT_SITEMAP_LIMITS, discoverSitemaps, playwrightSitemapFetcher, type SitemapResult } from './sitemap.js';
import { TEMPLATES, type Platform, type Template } from './types.js';

export interface DiscoverOptions {
  readonly perTemplate: number;
  readonly maxCategoryHops: number;
  readonly probeFunnel: boolean;
  readonly budget: Budget;
  /** Planın sayfa×görünüm kotası ve görünüm sayısı (ScanProfile ile gelir): aday havuzu kotayı dolduracak kadar büyütülür. */
  readonly maxPages?: number;
  readonly viewports?: readonly string[];
  /** Sitemap keşfi açık mı (varsayılan açık). */
  readonly sitemap?: boolean;
  /** Yalnız ana sayfa: link atlaması, sepet yoklaması yok; seçim yalnız ana sayfa. */
  readonly homeOnly?: boolean;
  /** Ana sayfa açılıp şablon sınıflandırmasına geçildiğinde (ilerleme kalp atışı için). */
  readonly onTemplates?: () => void;
}

export const DEFAULT_DISCOVER_OPTIONS: DiscoverOptions = {
  perTemplate: MAX_PAGES_PER_TEMPLATE,
  maxCategoryHops: MAX_CATEGORY_HOPS,
  probeFunnel: true,
  budget: UNLIMITED_BUDGET,
};

export interface DiscoverDeps {
  readonly context: BrowserContext;
  readonly throttle: Throttle;
  readonly robots: RobotsPolicy;
  readonly options?: DiscoverOptions;
  /** Ana sayfa açılıp çerez bannerı kapatıldığında (ek gezinme olmadan site düzeyi denetimler için; ör. EAA beyan linki). */
  readonly onHome?: (page: Page, finalOrigin: URL) => Promise<void>;
}

interface Session {
  readonly deps: DiscoverDeps;
  readonly options: DiscoverOptions;
  readonly page: Page;
  readonly origin: URL;
  readonly ctx: ClassifyContext;
  readonly notes: string[];
}

/** Planın URL kotası (sayfa×görünüm / görünüm); bilinmiyorsa 0 (yalnız tür başına temsilci). */
const urlTarget = (o: DiscoverOptions): number => (o.maxPages && o.viewports?.length ? Math.floor(o.maxPages / o.viewports.length) : 0);
const optionsOf = (deps: DiscoverDeps): DiscoverOptions => deps.options ?? DEFAULT_DISCOVER_OPTIONS;
/** Keşifte yeni sayfa açmaya yetecek süre kaldı mı. */
const hasTime = (deps: DiscoverDeps): boolean => optionsOf(deps).budget.remainingMs() >= MIN_PAGE_BUDGET_MS;
const pageMs = (deps: DiscoverDeps): number => optionsOf(deps).budget.cap(PAGE_LOAD_MAX_MS);

interface Link {
  readonly href: string;
  readonly text: string;
}

async function collectLinks(page: Page, origin: URL): Promise<PoolInput[]> {
  const raw: Link[] = await page.$$eval('a[href]', (anchors) =>
    anchors.map((a) => ({ href: (a as HTMLAnchorElement).href, text: (a.textContent ?? a.getAttribute('aria-label') ?? '').slice(0, 120) })),
  );
  return raw.flatMap((l) => {
    const url = canonicalize(l.href, origin);
    return url ? [{ url, text: l.text }] : [];
  });
}

/** Sayfayı açar, işaretlerle kendi türünü düzeltir ve linklerini havuza ekler. */
async function harvest(s: Session, pool: Pool, url: string): Promise<{ pool: Pool; ok: boolean; added: number }> {
  const outcome = await loadPage(s.page, url, s.deps.throttle, pageMs(s.deps));
  if (!outcome.ok) return { pool, ok: false, added: 0 };
  const own = new URL(url);
  const refined = refineKind(classifyKind(own, s.ctx.platform, s.ctx.siteType), await collectSignals(s.page));
  const self: PoolInput[] = refined === 'skip' ? [] : [{ url: own, kind: refined }];
  const links = await collectLinks(s.page, s.origin);
  const next = addToPool(addToPool(pool, self, 'link', s.ctx), links, 'link', s.ctx);
  return { pool: next, ok: true, added: next.entries.size - pool.entries.size };
}

/**
 * E-ticaret: ana sayfada ürün linki yoksa kategori sayfalarına iner (vitrin -> liste -> ürün).
 * Her atlamada yeni keşfedilen (daha derin) kategori linki tercih edilir.
 */
async function hopForProducts(s: Session, start: Pool): Promise<Pool> {
  let pool = start;
  const visited = new Set<string>();
  let preferred: readonly string[] = [];
  for (let hop = 0; hop < s.options.maxCategoryHops && entriesOf(pool, 'product').length === 0; hop += 1) {
    if (!hasTime(s.deps)) {
      s.notes.push('Süre sınırı nedeniyle kategori atlaması durduruldu');
      break;
    }
    const categories = entriesOf(pool, 'category').map((e) => e.url);
    const next = [...preferred, ...categories].find((u) => !visited.has(u));
    if (!next) break;
    visited.add(next);
    const known = new Set(categories);
    const result = await harvest(s, pool, next);
    pool = result.pool;
    s.notes.push(`Ürün linki için kategori sayfası açıldı: ${next} (${result.ok ? `${entriesOf(pool, 'product').length} ürün linki` : 'başarısız'})`);
    preferred = entriesOf(pool, 'category').map((e) => e.url).filter((u) => !known.has(u));
  }
  return pool;
}

/** Genel site: içerik sayfası bulunamadıysa bir blog dizini/liste sayfası açılıp makale linkleri toplanır. */
async function hopForContent(s: Session, start: Pool): Promise<Pool> {
  let pool = start;
  const hubs = [...entriesOf(pool, 'blog-index'), ...entriesOf(pool, 'listing')].map((e) => e.url);
  for (const hub of hubs.slice(0, MAX_CONTENT_HOPS)) {
    if (entriesOf(pool, 'content').length > 0) break;
    if (!hasTime(s.deps)) {
      s.notes.push('Süre sınırı nedeniyle içerik atlaması durduruldu');
      break;
    }
    const result = await harvest(s, pool, hub);
    pool = result.pool;
    s.notes.push(`İçerik linki için liste sayfası açıldı: ${hub} (${result.ok ? `${result.added} yeni link` : 'başarısız'})`);
  }
  return pool;
}

/** Sepet/ödeme linkle bulunamadıysa platformun bilinen yollarını hafif GET ile yoklar (yalnız e-ticaret sitesinde). */
async function probeFunnel(s: Session, start: Pool): Promise<Pool> {
  const paths = probePaths(s.ctx.platform);
  let pool = start;
  for (const kind of ['cart', 'checkout'] as const) {
    if (entriesOf(pool, kind).length > 0) continue;
    for (const path of paths[kind]) {
      if (!hasTime(s.deps)) {
        s.notes.push(`${kind}: süre sınırı nedeniyle yoklama yapılmadı`);
        break;
      }
      const url = new URL(path, s.origin).toString();
      if (!s.deps.robots.isAllowed(url)) {
        s.notes.push(`${kind}: ${path} robots.txt ile yasak, yoklanmadı`);
        continue;
      }
      await s.deps.throttle.wait();
      const res = await safeGet(s.deps.context.request, url, { timeout: 15_000 }).catch(() => null);
      const finalPath = res ? new URL(res.url()).pathname : '';
      if (res && res.ok() && finalPath !== '/') {
        const probed = canonicalize(url, s.origin);
        if (probed) pool = addToPool(pool, [{ url: probed, kind }], 'probe', s.ctx);
        s.notes.push(`${kind}: ${path} yoklandı (HTTP ${res.status()}, son yol ${finalPath})`);
        break;
      }
      s.notes.push(`${kind}: ${path} yoklandı, uygun değil (${res ? `HTTP ${res.status()} -> ${finalPath}` : 'istek hatası'})`);
    }
  }
  return pool;
}

const EMPTY_SITEMAP: SitemapResult = {
  urls: [], sitemapsRead: [], declaredInRobots: 0, requests: 0, durationMs: 0, budgetHit: false, notes: [],
  skipped: { robots: 0, offOrigin: 0, urlCap: 0, childCap: 0, unreadable: 0 },
};

async function readSitemaps(s: Session): Promise<SitemapResult> {
  if (s.options.sitemap === false) return EMPTY_SITEMAP;
  const budgetMs = Math.floor(Math.min(SITEMAP_TOTAL_BUDGET_MS, s.options.budget.remainingMs() * SITEMAP_BUDGET_SHARE));
  return discoverSitemaps(
    s.origin,
    { fetch: playwrightSitemapFetcher(s.deps.context.request, s.deps.throttle), isAllowed: s.deps.robots.isAllowed },
    { ...DEFAULT_SITEMAP_LIMITS, budgetMs },
  );
}

function countTemplates(byKind: Readonly<Record<PageKind, number>>): Record<Template, number> {
  const counts = Object.fromEntries(TEMPLATES.map((t) => [t, 0])) as Record<Template, number>;
  for (const [kind, n] of Object.entries(byKind) as [PageKind, number][]) {
    if (kind !== 'home') counts[kindToTemplate(kind)] += n;
  }
  return counts;
}

function coverageOf(pool: Pool, sitemap: SitemapResult, candidates: number, siteType: ClassifyContext['siteType']): DiscoveryCoverage {
  const discovered = pool.entries.size;
  return {
    siteType,
    discovered,
    sitemapUrls: sitemap.urls.length,
    sitemapOnlyUrls: countVia(pool, 'sitemap'),
    linkUrls: countVia(pool, 'link'),
    candidates,
    byKind: countByKind(pool),
    skippedReason: {
      robots: pool.skipped.robots + sitemap.skipped.robots,
      fileType: pool.skipped.fileType,
      sitemapOffOrigin: sitemap.skipped.offOrigin,
      sitemapUrlCap: sitemap.skipped.urlCap,
      sitemapChildCap: sitemap.skipped.childCap,
      sitemapUnreadable: sitemap.skipped.unreadable,
      perTemplateCap: Math.max(0, discovered - candidates),
    },
    sitemap: {
      declaredInRobots: sitemap.declaredInRobots,
      read: sitemap.sitemapsRead,
      requests: sitemap.requests,
      durationMs: sitemap.durationMs,
      budgetHit: sitemap.budgetHit,
    },
  };
}

/** Ana sayfa açılamadığında: hiçbir şey keşfedilmedi. */
const emptyCoverage = (): DiscoveryCoverage => ({
  siteType: 'generic', discovered: 0, sitemapUrls: 0, sitemapOnlyUrls: 0, linkUrls: 0, candidates: 0, byKind: emptyKindCounts(), skippedReason: {},
  sitemap: { declaredInRobots: 0, read: [], requests: 0, durationMs: 0, budgetHit: false },
});

/** Ana sayfa linklerinden site tipini belirler: açık e-ticaret deseni (ürün/sepet/ödeme/kategori) sayısı. */
function strongCommerceLinks(links: readonly PoolInput[], platform: Platform): number {
  const commerce = new Set<PageKind>(['product', 'category', 'cart', 'checkout']);
  return links.filter((l) => {
    const c = classifyKind(l.url, platform, 'ecommerce');
    return c.strong && c.kind !== 'skip' && commerce.has(c.kind);
  }).length;
}

export async function discover(inputUrl: string, deps: DiscoverDeps): Promise<DiscoveryWithCoverage> {
  const origin = new URL(new URL(inputUrl).origin);
  const homeUrl = new URL('/', origin).toString();
  const base = { origin: origin.toString(), robots: deps.robots.summary, skippedByRobots: [] as string[] };
  const empty = { platform: 'unknown' as Platform, linksFound: 0, candidatesByTemplate: countTemplates(emptyKindCounts()), selected: [], coverage: emptyCoverage() };

  if (!deps.robots.summary.homeAllowed) {
    return { ...base, ...empty, homeStatus: 'error', requestsMade: deps.throttle.count(), notes: ['robots.txt ana sayfayı bu bota yasaklıyor; tarama yapılmadı.'] };
  }

  const page = await deps.context.newPage();
  try {
    const home = await loadPage(page, homeUrl, deps.throttle, pageMs(deps));
    if (!home.ok) {
      const status = home.blocked ? 'blocked' : 'error';
      return { ...base, ...empty, homeStatus: status, requestsMade: deps.throttle.count(), notes: [`Ana sayfa açılamadı: ${home.error ?? 'bilinmiyor'} (HTTP ${home.httpStatus ?? '-'})`] };
    }
    const consent = await dismissConsent(page);
    const platform = detectPlatform(await page.content());
    const finalOrigin = new URL(new URL(home.finalUrl).origin);
    await deps.onHome?.(page, finalOrigin);
    const homeSignals = await collectSignals(page);
    const links = await collectLinks(page, finalOrigin);
    const siteType = detectSiteType(platform, homeSignals, strongCommerceLinks(links, platform));
    const options = optionsOf(deps);
    const ctx: ClassifyContext = { platform, siteType, isAllowed: deps.robots.isAllowed };
    const finalHome = canonicalize(home.finalUrl, finalOrigin)?.toString() ?? homeUrl;
    const s: Session = { deps, options, page, origin: finalOrigin, ctx, notes: [`Çerez bannerı (keşif): ${consent}`, `Platform tahmini: ${platform}`, `Site tipi: ${siteType}`] };
    options.onTemplates?.();

    let pool = addToPool(emptyPool(finalHome), links, 'link', ctx);
    const disallowedLinks = pool.skipped.robots;
    const sitemap = await readSitemaps(s);
    pool = addToPool(pool, sitemap.urls.map((u) => ({ url: new URL(u) })), 'sitemap', ctx);
    s.notes.push(`Sitemap: ${sitemap.sitemapsRead.length} dosya, ${sitemap.urls.length} URL (${sitemap.requests} istek, ${Math.round(sitemap.durationMs / 100) / 10} sn${sitemap.budgetHit ? ', bütçe doldu' : ''})`);

    if (!options.homeOnly) {
      pool = siteType === 'ecommerce' ? await hopForProducts(s, pool) : await hopForContent(s, pool);
      if (siteType === 'ecommerce' && options.probeFunnel) pool = await probeFunnel(s, pool);
    }

    const picked = selectFromPool(pool, options.perTemplate, urlTarget(options));
    const selected = options.homeOnly ? picked.filter((c) => c.source === 'home') : picked;
    const coverage = coverageOf(pool, sitemap, selected.length, siteType);
    return {
      ...base,
      platform,
      homeStatus: 'ok',
      linksFound: links.length,
      candidatesByTemplate: countTemplates(coverage.byKind),
      selected,
      skippedByRobots: [...new Set(links.map((l) => l.url.toString()).filter((u) => !deps.robots.isAllowed(u)))],
      requestsMade: deps.throttle.count(),
      notes: [...s.notes, ...(disallowedLinks > 0 ? [`robots.txt nedeniyle ${disallowedLinks} link atlandı`] : []), ...sitemap.notes.slice(0, 8).map((n) => `sitemap: ${n}`)],
      coverage,
    };
  } finally {
    await page.close().catch(() => undefined);
  }
}
