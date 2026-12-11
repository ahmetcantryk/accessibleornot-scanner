import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SITEMAP_LIMITS, decodeSitemapBody, discoverSitemaps, parseSitemap, rankChildSitemaps, type SitemapFetcher, type SitemapResponse } from '../src/sitemap.js';

const ORIGIN = 'https://site.com';

const urlset = (paths: readonly string[], host = ORIGIN): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${paths.map((p) => `  <url><loc>${host}${p}</loc><lastmod>2026-10-01</lastmod><image:image><image:loc>${host}/img${p}.jpg</image:loc></image:image></url>`).join('\n')}
</urlset>`;

const index = (files: readonly string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${files.map((f) => `  <sitemap><loc>${f}</loc></sitemap>`).join('\n')}
</sitemapindex>`;

const ok = (url: string, body: string | Buffer, contentType = 'application/xml'): SitemapResponse => ({
  status: 200, url, contentType, body: typeof body === 'string' ? Buffer.from(body) : body,
});
const notFound = (url: string): SitemapResponse => ({ status: 404, url, contentType: 'text/html', body: Buffer.from('<html>yok</html>') });

/** Sahte ağ: yol -> yanıt; istenen URL'ler kaydedilir; her istek saati `stepMs` ilerletir. */
function fakeNet(routes: Readonly<Record<string, (url: string) => SitemapResponse>>, stepMs = 100) {
  let t = 0;
  const requested: string[] = [];
  const fetch: SitemapFetcher = async (url) => {
    requested.push(url);
    t += stepMs;
    const route = routes[new URL(url).pathname];
    return route ? route(url) : notFound(url);
  };
  return { fetch, requested, now: () => t };
}

describe('parseSitemap', () => {
  it('urlset: yalnız sayfa <loc> değerleri, görsel loc alınmaz, XML varlıkları çözülür', () => {
    const parsed = parseSitemap(urlset(['/a', '/b?x=1&amp;y=2']));
    expect(parsed.type).toBe('urlset');
    expect(parsed.locs).toEqual([`${ORIGIN}/a`, `${ORIGIN}/b?x=1&y=2`]);
  });

  it('sitemap index: alt sitemap listesi; CDATA ve BOM desteklenir', () => {
    const body = `\uFEFF<sitemapindex><sitemap><loc><![CDATA[${ORIGIN}/post-sitemap.xml]]></loc></sitemap><sitemap>\n<loc> ${ORIGIN}/page-sitemap.xml </loc></sitemap></sitemapindex>`;
    expect(parseSitemap(body)).toEqual({ type: 'index', locs: [`${ORIGIN}/post-sitemap.xml`, `${ORIGIN}/page-sitemap.xml`] });
  });

  it('düz metin sitemap (satır başına URL) ve HTML yumuşak 404', () => {
    expect(parseSitemap(`${ORIGIN}/a\n${ORIGIN}/b\n`)).toEqual({ type: 'text', locs: [`${ORIGIN}/a`, `${ORIGIN}/b`] });
    expect(parseSitemap('<!doctype html><html><body>Sayfa bulunamadı</body></html>').type).toBe('invalid');
    expect(parseSitemap('merhaba dünya').type).toBe('invalid');
  });

  it('gzip gövde açılır; düz gövde aynen; boyut sınırı aşılırsa null', () => {
    const xml = urlset(['/a']);
    expect(decodeSitemapBody(gzipSync(Buffer.from(xml)), 1_000_000)).toBe(xml);
    expect(decodeSitemapBody(Buffer.from(xml), 1_000_000)).toBe(xml);
    expect(decodeSitemapBody(Buffer.from(xml), 10)).toBeNull();
  });

  it('alt sitemap sırası: sayfa/yazı/ürün önce, etiket/görsel sona', () => {
    expect(rankChildSitemaps([`${ORIGIN}/tag-sitemap.xml`, `${ORIGIN}/product-sitemap.xml`, `${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`])).toEqual([
      `${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`, `${ORIGIN}/product-sitemap.xml`, `${ORIGIN}/tag-sitemap.xml`,
    ]);
  });
});

describe('discoverSitemaps', () => {
  const allowAll = (): boolean => true;

  it('robots.txt Sitemap satırı -> index -> alt sitemapler; aynı site, tekil, sorgu atılır', async () => {
    const net = fakeNet({
      '/robots.txt': (u) => ok(u, `User-agent: *\nDisallow: /gizli\nSitemap: ${ORIGIN}/sitemap_index.xml\nSitemap: https://baska.com/sitemap.xml\n`, 'text/plain'),
      '/sitemap_index.xml': (u) => ok(u, index([`${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`, 'https://cdn.baska.com/x.xml'])),
      '/page-sitemap.xml': (u) => ok(u, urlset(['/', '/hakkimizda', '/iletisim', '/hakkimizda?utm=1'])),
      '/post-sitemap.xml': (u) => ok(u, gzipSync(Buffer.from(urlset(['/blog/a', '/blog/b']) + urlset(['/x'], 'https://baska.com')))),
    });
    const result = await discoverSitemaps(ORIGIN, { fetch: net.fetch, isAllowed: allowAll, now: net.now });
    expect(result.urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/hakkimizda`, `${ORIGIN}/iletisim`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`]);
    expect(result.declaredInRobots).toBe(2);
    expect(result.sitemapsRead).toEqual([`${ORIGIN}/sitemap_index.xml`, `${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`]);
    // robots (başka site) + index'teki CDN sitemap'i + post sitemap'teki başka site URL'si
    expect(result.skipped.offOrigin).toBe(3);
    // robots sayfa verdiği için /sitemap.xml tahmini istenmez
    expect(net.requested).not.toContain(`${ORIGIN}/sitemap.xml`);
  });

  it('robots.txt sitemap bildirmezse /sitemap.xml ve /sitemap_index.xml denenir; www farkı aynı site sayılır', async () => {
    const net = fakeNet({
      '/robots.txt': (u) => ok(u, 'User-agent: *\nAllow: /\n', 'text/plain'),
      '/sitemap_index.xml': (u) => ok(u, urlset(['/a', '/b'], 'https://www.site.com')),
    });
    const result = await discoverSitemaps(ORIGIN, { fetch: net.fetch, isAllowed: allowAll, now: net.now });
    expect(net.requested).toEqual([`${ORIGIN}/robots.txt`, `${ORIGIN}/sitemap.xml`, `${ORIGIN}/sitemap_index.xml`]);
    expect(result.urls).toEqual([`${ORIGIN}/a`, `${ORIGIN}/b`]);
    expect(result.skipped.unreadable).toBe(1);
  });

  it('robots.txt yasağına uyar: yasak sayfa alınmaz, yasak sitemap okunmaz', async () => {
    const net = fakeNet({
      '/sitemap.xml': (u) => ok(u, index([`${ORIGIN}/gizli/sitemap.xml`, `${ORIGIN}/acik.xml`])),
      '/acik.xml': (u) => ok(u, urlset(['/a', '/gizli/b'])),
      '/gizli/sitemap.xml': (u) => ok(u, urlset(['/c'])),
    });
    const isAllowed = (u: string): boolean => !new URL(u).pathname.startsWith('/gizli');
    const result = await discoverSitemaps(ORIGIN, { fetch: net.fetch, isAllowed, now: net.now, robotsSitemaps: [] });
    expect(result.urls).toEqual([`${ORIGIN}/a`]);
    expect(result.skipped.robots).toBe(2);
    expect(net.requested).not.toContain(`${ORIGIN}/gizli/sitemap.xml`);
  });

  it('en çok 5 alt sitemap ve URL kotası (dosya başına + toplam)', async () => {
    const children = Array.from({ length: 8 }, (_, i) => `${ORIGIN}/s${i}.xml`);
    const routes: Record<string, (u: string) => SitemapResponse> = { '/sitemap.xml': (u) => ok(u, index(children)) };
    for (let i = 0; i < 8; i += 1) routes[`/s${i}.xml`] = (u) => ok(u, urlset(Array.from({ length: 30 }, (_, j) => `/s${i}/p${j}`)));
    const net = fakeNet(routes);
    const limits = { ...DEFAULT_SITEMAP_LIMITS, maxUrlsPerSitemap: 20, maxUrls: 70 };
    const result = await discoverSitemaps(ORIGIN, { fetch: net.fetch, isAllowed: allowAll, now: net.now, robotsSitemaps: [`${ORIGIN}/sitemap.xml`] }, limits);
    expect(result.skipped.childCap).toBe(3);
    expect(net.requested).toHaveLength(1 + 5);
    expect(result.urls).toHaveLength(70);
    expect(result.skipped.urlCap).toBe(5 * 30 - 70);
  });

  it('toplam süre bütçesi: bütçe dolunca kalan sitemapler okunmaz', async () => {
    const children = Array.from({ length: 5 }, (_, i) => `${ORIGIN}/s${i}.xml`);
    const routes: Record<string, (u: string) => SitemapResponse> = { '/sitemap.xml': (u) => ok(u, index(children)) };
    for (let i = 0; i < 5; i += 1) routes[`/s${i}.xml`] = (u) => ok(u, urlset([`/p${i}`]));
    const net = fakeNet(routes, 5_000);
    const result = await discoverSitemaps(ORIGIN, { fetch: net.fetch, isAllowed: allowAll, now: net.now, robotsSitemaps: [`${ORIGIN}/sitemap.xml`] });
    expect(result.budgetHit).toBe(true);
    expect(net.requested).toHaveLength(3);
    expect(result.urls).toEqual([`${ORIGIN}/p0`, `${ORIGIN}/p1`]);
  });

  it('ağ hatası ve başka siteye yönlenme taramayı durdurmaz', async () => {
    const fetch: SitemapFetcher = async (url) => {
      if (url.endsWith('/sitemap.xml')) throw new Error('ECONNRESET');
      return ok('https://baska.com/sitemap_index.xml', urlset(['/a']));
    };
    const result = await discoverSitemaps(ORIGIN, { fetch, isAllowed: allowAll, robotsSitemaps: [] });
    expect(result.urls).toEqual([]);
    expect(result.skipped.unreadable).toBe(2);
    expect(result.notes.join(' ')).toMatch(/ECONNRESET/);
  });
});
