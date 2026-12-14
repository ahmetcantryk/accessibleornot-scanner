import { describe, expect, it } from 'vitest';
import { failedAccessibilityAudits, metricsPageMaxMs, METRICS_PAGE_MAX_MS, type LhrLike } from '../src/metrics.js';
import { homeOnlyEnabled, homeOnlyProfile, scanProfile } from '../src/scan-limits.js';
import { loadWaitMs } from '../src/lighthouse.js';
import { betterResult, CSV_COLUMNS, median, summarize, toCsv } from '../research/scripts/aggregate-core.js';
import {
  brandOf,
  deterministicOrder,
  guessLanguage,
  hasExcludedKeyword,
  hasExcludedTitle,
  isAllowedLanguage,
  isBlocklisted,
  isChallengeOrParkedTitle,
  looksLikeLoginPage,
  parseHostsBlocklist,
} from '../research/scripts/list-filters.js';
import { fileKey, parseResearchList, shardOf } from '../research/scripts/research-list.js';
import { failedSiteResult, sanitizeError, siteResultFromReport, type SiteResult } from '../research/scripts/site-result.js';
import { fakeReport } from './fixtures.js';

const LIMITS = { SCAN_MAX_MS: 100_000, SCAN_MAX_PAGES: 20, SCAN_METRICS_MAX_MS: 70_000 };

describe('yalnız ana sayfa profili', () => {
  it('full: masaüstü + mobil korunur, kota 2, atlama/yoklama/sitemap kapalı, Lighthouse 1 sayfa', () => {
    const p = homeOnlyProfile(scanProfile('full', LIMITS, ['axe', 'ibm']));
    expect(p).toMatchObject({ homeOnly: true, sitemap: false, maxPages: 2, viewports: ['desktop', 'mobile'], maxCategoryHops: 0, probeFunnel: false, metricsPages: 1, perTemplate: 1 });
    expect(p.maxMs).toBe(100_000);
    expect(p.metricsMaxMs).toBe(70_000);
  });

  it('quick: tek görünüm, Lighthouse yalnız ana sayfa', () => {
    expect(homeOnlyProfile(scanProfile('quick', LIMITS, ['axe']))).toMatchObject({ maxPages: 1, metricsPages: 1 });
  });

  it('SCAN_HOME_ONLY yalnız açık değerlerde etkin', () => {
    expect(homeOnlyEnabled({ SCAN_HOME_ONLY: '1' })).toBe(true);
    expect(homeOnlyEnabled({ SCAN_HOME_ONLY: 'true' })).toBe(true);
    expect(homeOnlyEnabled({ SCAN_HOME_ONLY: '0' })).toBe(false);
    expect(homeOnlyEnabled({})).toBe(false);
  });
});

describe('Lighthouse başarısız erişilebilirlik denetimleri', () => {
  it('ağırlıklı ve ağırlıksız (puanı etkilemeyen) ayrılır; elle ve uygulanamaz denetimler sayılmaz', () => {
    const lhr: LhrLike = {
      categories: {
        accessibility: {
          score: 1,
          auditRefs: [
            { id: 'color-contrast', weight: 7 }, { id: 'image-alt', weight: 10 }, { id: 'landmark-one-main', weight: 0 },
            { id: 'focus-traps', weight: 0 }, { id: 'tabindex', weight: 7 },
          ],
        },
      },
      audits: {
        'color-contrast': { score: 1 }, 'image-alt': { score: 0, scoreDisplayMode: 'binary' }, 'landmark-one-main': { score: 0, scoreDisplayMode: 'binary' },
        'focus-traps': { score: 0, scoreDisplayMode: 'manual' }, tabindex: { score: null, scoreDisplayMode: 'notApplicable' },
      },
    };
    expect(failedAccessibilityAudits(lhr)).toEqual({ weighted: ['image-alt'], unweighted: ['landmark-one-main'] });
  });

  it('tek ölçüm sınırı ortamdan; geçersiz değer açık hata', () => {
    expect(metricsPageMaxMs({})).toBe(METRICS_PAGE_MAX_MS);
    expect(metricsPageMaxMs({ SCAN_METRICS_PAGE_MAX_MS: '100000' })).toBe(100_000);
    expect(() => metricsPageMaxMs({ SCAN_METRICS_PAGE_MAX_MS: '5' })).toThrow(/geçersiz/);
  });

  it('yükleme beklemesi ölçüm süresinin yarısı, en çok 45 sn: denetimlere süre kalır', () => {
    expect(loadWaitMs(45_000)).toBe(22_500);
    expect(loadWaitMs(100_000)).toBe(45_000);
    expect(loadWaitMs(6_000)).toBe(5_000);
  });

  it('kategori yoksa undefined', () => {
    expect(failedAccessibilityAudits({ categories: {}, audits: {} })).toBeUndefined();
  });
});

describe('liste örnekleme kuralları', () => {
  it('marka: ülke alan adları tekilleşir', () => {
    expect(brandOf('www.google.co.uk')).toBe('google');
    expect(brandOf('google.de')).toBe('google');
    expect(brandOf('news.bbc.co.uk')).toBe('bbc');
    expect(brandOf('example.com')).toBe('example');
  });

  it('blok listesi üst alanları da kapsar', () => {
    const list = parseHostsBlocklist('# yorum\n0.0.0.0 bad.example\n0.0.0.0 www.worse.test\n127.0.0.1 localhost\n');
    expect(isBlocklisted('cdn.bad.example', list)).toBe(true);
    expect(isBlocklisted('worse.test', list)).toBe(true);
    expect(isBlocklisted('good.example', list)).toBe(false);
  });

  it('kategori sezgisi: alan adı geniş, başlık dar', () => {
    expect(hasExcludedKeyword('bestcasino.com')).toBe(true);
    expect(hasExcludedKeyword('wikipedia.org')).toBe(false);
    expect(hasExcludedTitle('Live Casino and Sportsbook')).toBe(true);
    expect(hasExcludedTitle('Breaking news: court rules on abuse case')).toBe(false);
  });

  it('seed ile sıra tekrarlanabilir ve seed değişince değişir', () => {
    const rows = ['a.com', 'b.com', 'c.com', 'd.com', 'e.com'].map((domain) => ({ domain }));
    expect(deterministicOrder(rows, 's1')).toEqual(deterministicOrder(rows, 's1'));
    expect(deterministicOrder(rows, 's1').map((r) => r.domain)).not.toEqual(deterministicOrder(rows, 's2').map((r) => r.domain));
  });

  it('dil: lang özniteliği, Content-Language, og:locale, sonra İngilizce metin sezgisi', () => {
    expect(guessLanguage('<html lang="de-DE"><body>x</body></html>', null)).toEqual({ lang: 'de', source: 'html-lang' });
    expect(guessLanguage('<html><body>x</body></html>', 'fr')).toEqual({ lang: 'fr', source: 'content-language' });
    expect(guessLanguage('<html><head><meta property="og:locale" content="pt_BR"></head></html>', null)).toEqual({ lang: 'pt', source: 'og-locale' });
    const english = `<html><body>${'Learn more about the products and services for your team with our new tools. '.repeat(6)}</body></html>`;
    expect(guessLanguage(english, null)).toEqual({ lang: 'en', source: 'text-heuristic' });
    expect(isAllowedLanguage(guessLanguage('<html lang="ja">', null))).toBe(false);
    expect(isAllowedLanguage(guessLanguage('<html lang="sv">', null))).toBe(true);
  });

  it('bot doğrulama ve park sayfaları tanınır', () => {
    expect(isChallengeOrParkedTitle('Checking your browser - reCAPTCHA')).toBe(true);
    expect(isChallengeOrParkedTitle('Just a moment...')).toBe(true);
    expect(isChallengeOrParkedTitle('Domain Information')).toBe(true);
    expect(isChallengeOrParkedTitle('Welcome to Python.org')).toBe(false);
  });

  it('Latin olmayan sayfadaki birkaç İngilizce kelime İngilizce sayılmaz', () => {
    const ja = `<html><body>${'パチンコ情報サイトへようこそ。最新の機種情報 the and of to for '.repeat(30)}</body></html>`;
    expect(guessLanguage(ja, null)).toEqual({ lang: null, source: 'none' });
  });

  it('giriş sayfasına yönlenme tanınır', () => {
    expect(looksLikeLoginPage(new URL('https://example.com/login?next=/'))).toBe(true);
    expect(looksLikeLoginPage(new URL('https://accounts.example.com/'))).toBe(true);
    expect(looksLikeLoginPage(new URL('https://example.com/'))).toBe(false);
  });
});

describe('araştırma listesi', () => {
  it('yorumlar atlanır, tekrarlar tekilleşir, varsayılan yalnız ana sayfa', () => {
    const list = parseResearchList('# başlık\n\nhttps://a.com/\nhttps://b.com/\nhttps://a.com/\n');
    expect(list).toEqual({ urls: ['https://a.com/', 'https://b.com/'], pages: 'home' });
    expect(parseResearchList('# pages: full\nhttps://a.com/').pages).toBe('full');
  });

  it('HTTPS olmayan URL reddedilir', () => {
    expect(() => parseResearchList('http://a.com/')).toThrow(/HTTPS/);
  });

  it('parçalar ayrık ve birleşimi listenin tamamı', () => {
    const items = Array.from({ length: 23 }, (_, i) => i);
    const parts = Array.from({ length: 5 }, (_, s) => shardOf(items, s, 5));
    expect(parts.flat().toSorted((a, b) => a - b)).toEqual(items);
    expect(Math.max(...parts.map((p) => p.length)) - Math.min(...parts.map((p) => p.length))).toBeLessThanOrEqual(1);
    expect(() => shardOf(items, 5, 5)).toThrow();
  });

  it('dosya anahtarı host', () => {
    expect(fileKey('https://www.example.co.uk/x?y=1')).toBe('www.example.co.uk');
  });
});

describe('site sonucu (kompakt, içeriksiz)', () => {
  it('axe WCAG ve best-practice ayrılır; etkiye göre kural ve düğüm sayıları; HTML örneği taşınmaz', () => {
    const r = siteResultFromReport('https://shop.test/', fakeReport('https://shop.test/'));
    expect(r.status).toBe('ok');
    expect(r.axeWcagRules).toEqual({ critical: 2, serious: 2, moderate: 0, minor: 0 });
    expect(r.axeBestPracticeRuleList).toEqual(['region']);
    expect(r.axeWcagRuleList[0]).toMatchObject({ rule: 'color-contrast', nodes: 14, viewports: ['desktop'] });
    expect(JSON.stringify(r)).not.toMatch(/<x |samples|html/);
    expect(r.lighthouse.accessibility).toBeNull();
  });

  it('robots yasağı ve ana sayfa hatası ayrı durumlar', () => {
    const base = fakeReport('https://shop.test/');
    const robots = { ...base, discovery: { ...base.discovery, robots: { ...base.discovery.robots, homeAllowed: false }, homeStatus: 'error' as const } };
    expect(siteResultFromReport('https://shop.test/', robots).status).toBe('robots-disallowed');
    const blocked = { ...base, discovery: { ...base.discovery, homeStatus: 'blocked' as const, notes: ['Ana sayfa açılamadı: challenge https://shop.test/x (HTTP 403)'] } };
    const b = siteResultFromReport('https://shop.test/', blocked);
    expect(b.status).toBe('blocked');
    expect(b.error).not.toContain('https://');
  });

  it('hata metninden URL ayıklanır', () => {
    expect(sanitizeError('failed at https://a.com/secret?x=1 now')).toBe('failed at <url> now');
  });
});

describe('özet', () => {
  const withLh = (r: SiteResult, a11y: number | null, perf = 50): SiteResult => ({ ...r, lighthouse: { ...r.lighthouse, status: 'complete', accessibility: a11y, performance: perf } });
  const ok = siteResultFromReport('https://a.test/', fakeReport('https://a.test/'));
  const clean: SiteResult = { ...ok, inputUrl: 'https://c.test/', axeWcagRules: { critical: 0, serious: 0, moderate: 0, minor: 0 }, axeWcagNodes: { critical: 0, serious: 0, moderate: 0, minor: 0 }, axeWcagRuleList: [] };
  const rows = [withLh(ok, 100), withLh(clean, 100), withLh({ ...ok, inputUrl: 'https://b.test/' }, 85), failedSiteResult('https://d.test/', 'timeout', 'x', 240_000)];

  it('Lighthouse 100 grubunda axe ihlali olan site sayısı, kural sıklığı ve medyan', () => {
    const s = summarize(rows);
    expect(s.byStatus).toEqual({ ok: 3, timeout: 1 });
    expect(s.lighthouseA11yBands).toEqual({ score100: 2, score90to99: 0, below90: 1 });
    expect(s.groups.lighthouse100).toMatchObject({ sites: 2, withAxeWcagViolations: 1, withAxeWcagViolationsPct: 50, medianAxeWcagRules: 2 });
    expect(s.groups.lighthouse100.topAxeWcagRules[0]).toMatchObject({ rule: 'button-name', sites: 1 });
  });

  it('CSV başlığı sütun listesiyle aynı, satır sayısı = site sayısı', () => {
    const lines = toCsv(rows).trim().split('\n');
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(rows.length + 1);
  });

  it('yeniden deneme: taranmış ve Lighthouse ölçülmüş sonuç kazanır, eşitse yenisi', () => {
    const old = { ...withLh(ok, null), startedAt: '2026-12-11T02:00:00Z' };
    const retry = { ...withLh(ok, 100), startedAt: '2026-12-11T03:00:00Z' };
    expect(betterResult(old, retry)).toBe(retry);
    expect(betterResult(retry, { ...old, startedAt: '2026-12-11T04:00:00Z' })).toBe(retry);
    const failed = failedSiteResult('https://a.test/', 'timeout', 'x', 1);
    expect(betterResult(old, failed)).toBe(old);
  });

  it('medyan çift sayıda ortalama', () => {
    expect(median([1, 3, 2, 10])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
