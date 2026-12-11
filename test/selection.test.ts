import { describe, expect, it } from 'vitest';
import { addToPool, countByKind, emptyPool, selectFromPool, type ClassifyContext } from '../src/candidate-pool.js';
import { buildCoverage, type DiscoveryWithCoverage } from '../src/coverage.js';
import { kindOf, type KindedCandidate } from '../src/page-kind.js';
import { planPages, selectQuick } from '../src/plan.js';
import { fakeDiscovery, pageScan } from './fixtures.js';

const ORIGIN = 'https://kurum.org';
const u = (path: string): URL => new URL(`${ORIGIN}${path}`);
const GENERIC: ClassifyContext = { platform: 'unknown', siteType: 'generic', isAllowed: (url) => !url.includes('/yonetim') };

/** Kurumsal site: ana sayfa linkleri + sitemap. */
function corporatePool() {
  const links = ['/hakkimizda', '/iletisim', '/blog', '/kvkk', '/giris', '/arama', '/yonetim/panel', '/brosur.pdf', '/hizmetler'].map((p) => ({ url: u(p) }));
  const sitemap = ['/blog/eaa-rehberi', '/blog/wcag-22', '/blog/a/b/c/derin-yazi', '/hizmetler/denetim', '/hakkimizda', '/sss', '/galeri', '/vizyon'].map((p) => ({ url: u(p) }));
  return addToPool(addToPool(emptyPool(`${ORIGIN}/`), links, 'link', GENERIC), sitemap, 'sitemap', GENERIC);
}

describe('keşif havuzu', () => {
  it('link + sitemap tekilleşir; robots ve dosya linkleri sayılarak atlanır', () => {
    const pool = corporatePool();
    expect(pool.entries.size).toBe(1 + 7 + 7); // ana sayfa + 7 link (yasak ve pdf hariç) + 7 yeni sitemap URL'si (/hakkimizda zaten var)
    expect(pool.skipped).toEqual({ robots: 1, fileType: 1 });
    expect(pool.entries.get(`${ORIGIN}/hakkimizda`)?.via).toBe('link');
    const counts = countByKind(pool);
    expect(counts).toMatchObject({ home: 1, content: 6, form: 1, 'blog-index': 1, legal: 1, account: 1, search: 1, listing: 1, docs: 1, media: 1 });
  });

  it('tür başına en çok N temsilci; içerikte sığ ve görünür (link) sayfa önce', () => {
    const selected = selectFromPool(corporatePool(), 2);
    const content = selected.filter((c) => c.kind === 'content').map((c) => c.url.replace(ORIGIN, ''));
    expect(content).toHaveLength(2);
    expect(content[0]).toBe('/hakkimizda');
    expect(content).not.toContain('/blog/a/b/c/derin-yazi');
    expect(selected[0]).toMatchObject({ kind: 'home', source: 'home', template: 'other' });
    // Rapor sözleşmesi: sitemap kaynağı "link" görünür, şablon 6 değerden biri.
    expect(selected.every((c) => ['home', 'link', 'probe'].includes(c.source))).toBe(true);
    expect(selected.find((c) => c.kind === 'account')?.template).toBe('account');
  });
});

describe('seçim algoritması (plan)', () => {
  it('önce her türden 1 (önem sırasıyla), kalan bütçe yine önem sırasıyla', () => {
    const plan = planPages(selectFromPool(corporatePool(), 3), 2, 24);
    const kinds = plan.candidates.map(kindOf);
    expect(kinds.slice(0, 11)).toEqual(['home', 'account', 'form', 'search', 'listing', 'blog-index', 'content', 'docs', 'media', 'legal', 'content']);
    expect(plan.candidates).toHaveLength(12);
    expect(new Set(plan.candidates.map((c) => c.url)).size).toBe(12);
  });

  it('kota küçükse kuyruk kesilir: ana sayfa + en önemli türler; kapsam kırpmayı sayar', () => {
    const plan = planPages(selectFromPool(corporatePool(), 3), 2, 8);
    expect(plan.candidates.map(kindOf)).toEqual(['home', 'account', 'form', 'search']);
    expect(plan.pageLimitHit).toBe(true);
    expect(plan.coverage?.skippedReason).toEqual({ pageLimit: plan.candidatesBeforeCap - 4 });
    expect(plan.coverage?.byTemplate.content).toEqual({ candidates: 3, selected: 0 });
  });

  it('e-ticaret: satın alma yolculuğu genel türlerden önce gelir', () => {
    const shop: ClassifyContext = { platform: 'shopify', siteType: 'ecommerce', isAllowed: () => true };
    const pool = addToPool(emptyPool('https://m.com/'), ['/products/a', '/collections/b', '/cart', '/account/login', '/pages/contact', '/blogs/news/x', '/policies/privacy-policy'].map((p) => ({ url: new URL(`https://m.com${p}`) })), 'link', shop);
    const plan = planPages(selectFromPool(pool, 3), 2, 20);
    expect(plan.candidates.map(kindOf)).toEqual(['home', 'product', 'category', 'cart', 'account', 'form', 'content', 'legal']);
    expect(plan.candidates.map((c) => c.template)).toEqual(['other', 'product', 'category', 'cart', 'account', 'other', 'other', 'other']);
  });

  it('büyük kota (growth/agency): havuz tür başına 3 ile kesilmez, kalan kota türler arasında dönüşümlü dolar; dil kopyası sona', () => {
    const blogLinks = Array.from({ length: 20 }, (_, i) => ({ url: u(`/blog/yazi-${i}`) }));
    const pool = addToPool(corporatePool(), [...blogLinks, { url: u('/tr/iletisim') }], 'sitemap', GENERIC);
    expect(selectFromPool(pool, 3)).toHaveLength(13);
    const big = selectFromPool(pool, 3, 25);
    expect(big).toHaveLength(25);
    expect(big.filter((c) => c.kind === 'content')).toHaveLength(25 - 10);
    const forms = big.filter((c) => c.kind === 'form').map((c) => c.url.replace(ORIGIN, ''));
    expect(forms).toEqual(['/iletisim', '/tr/iletisim']);
    // Kota havuzdan büyükse havuzun tamamı (ana sayfa 1 kez)
    expect(selectFromPool(pool, 3, 500)).toHaveLength(pool.entries.size);
  });

  it('hızlı mod genel sitede de ana sayfa + 2 anlamlı sayfa seçer (önceden yalnız ana sayfa)', () => {
    const picked = selectQuick(selectFromPool(corporatePool(), 3), 2);
    expect(picked.map(kindOf)).toEqual(['home', 'account', 'form']);
  });
});

describe('kapsam raporu', () => {
  it('keşfedilen / sitemap / seçilen / taranan ve nedenler', () => {
    const pool = corporatePool();
    const pooled = selectFromPool(pool, 3);
    const plan = planPages(pooled, 2, 8);
    const discovery: DiscoveryWithCoverage = {
      ...fakeDiscovery(ORIGIN),
      selected: plan.candidates,
      coverage: {
        siteType: 'generic', discovered: pool.entries.size, sitemapUrls: 8, sitemapOnlyUrls: 7, linkUrls: 7, candidates: pooled.length,
        byKind: countByKind(pool), skippedReason: { robots: 1, fileType: 1, perTemplateCap: pool.entries.size - pooled.length },
        sitemap: { declaredInRobots: 1, read: [`${ORIGIN}/sitemap.xml`], requests: 2, durationMs: 2000, budgetHit: false },
      },
    };
    const [home, account, form] = plan.candidates as KindedCandidate[];
    const scans = [
      pageScan(home!.url, 'other', []),
      pageScan(home!.url, 'other', [], [], 'mobile'),
      { ...pageScan(account!.url, 'account', []), status: 'blocked' as const },
      pageScan(form!.url, 'other', []),
    ];
    const coverage = buildCoverage(discovery, scans);
    expect(coverage).toMatchObject({ siteType: 'generic', discovered: 15, sitemapUrls: 8, selected: 4, scanned: 2 });
    expect(coverage.byTemplate.home).toEqual({ discovered: 1, selected: 1, scanned: 1 });
    expect(coverage.byTemplate.content).toEqual({ discovered: 6, selected: 0, scanned: 0 });
    expect(coverage.skippedReason).toEqual({
      robots: 1, fileType: 1, perTemplateCap: pool.entries.size - pooled.length, pageLimit: pooled.length - 4, blocked: 1, timeLimit: 1,
    });
  });

  it('eski keşif sonucunda (taslak yok) yalnız seçilen/taranan sayılır', () => {
    const coverage = buildCoverage({ ...fakeDiscovery(ORIGIN), selected: [{ url: `${ORIGIN}/`, template: 'other', source: 'home' }] }, [pageScan(`${ORIGIN}/`, 'other', [])]);
    expect(coverage).toMatchObject({ siteType: null, discovered: 1, sitemapUrls: 0, selected: 1, scanned: 1, skippedReason: {} });
  });
});
