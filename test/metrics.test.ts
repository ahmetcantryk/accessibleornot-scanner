import { describe, expect, it, vi } from 'vitest';
import { completedPayload, MAX_RESULT_BYTES } from '../src/api-client.js';
import { createBudget } from '../src/budget.js';
import {
  extractPageMetrics,
  median,
  METRICS_PAGE_BUDGET_MS,
  MetricsRunError,
  runMetricsLoop,
  selectMetricTargets,
  type LhrLike,
  type MetricTarget,
  type ReportMetrics,
} from '../src/metrics.js';
import { buildReport, renderMarkdown } from '../src/report.js';
import { envLimits, metricsDisabledNote, metricsEnabled, scanProfile, totalMaxMs, withMaxMs } from '../src/scan-limits.js';
import { DEFAULT_SCAN_LIMITS, jobProfile } from '../src/runner-core.js';
import type { PageCandidate, PageScan, RuleViolation } from '../src/types.js';
import { fakeDiscovery, pageScan, violation } from './fixtures.js';

const ORIGIN = 'https://magaza.com';

/** Lighthouse sonucu (LHR) taklidi: yalnız kullandığımız alanlar. */
function fakeLhr(perf = 0.91, overrides: Partial<LhrLike> = {}): LhrLike {
  return {
    categories: { performance: { score: perf }, accessibility: { score: 0.84 }, 'best-practices': { score: 1 }, seo: { score: 0.5 } },
    audits: {
      'largest-contentful-paint': { numericValue: 2178.753 },
      'cumulative-layout-shift': { numericValue: 0.01234 },
      'total-blocking-time': { numericValue: 120.4 },
      'first-contentful-paint': { numericValue: 1500.2 },
      'server-response-time': { numericValue: 103 },
      'total-byte-weight': { numericValue: 512_345 },
      diagnostics: { details: { items: [{ numRequests: 42 }] } },
    },
    ...overrides,
  };
}

const target = (path: string, template: PageCandidate['template'], isHome = false): MetricTarget => ({ url: `${ORIGIN}${path}`, template, isHome });

/** Elle ilerletilen saat: her ölçüm `stepMs` sürer. */
function clockedDeps(maxMs: number, stepMs: number, measureImpl?: (url: string) => LhrLike) {
  let now = 0;
  const budget = createBudget(maxMs, () => now);
  const measure = vi.fn(async (url: string, timeoutMs: number): Promise<LhrLike> => {
    now += Math.min(stepMs, timeoutMs);
    return measureImpl ? measureImpl(url) : fakeLhr();
  });
  return { budget, measure, engine: 'lighthouse@test' };
}

describe('Lighthouse sonucundan sayfa metrikleri', () => {
  it('puanları 0-100, süreleri ms, CLS 3 hane, istek sayısını diagnostics\'ten çıkarır', () => {
    expect(extractPageMetrics(fakeLhr(), target('/', 'other', true))).toEqual({
      url: `${ORIGIN}/`,
      templateKind: 'other',
      isHome: true,
      performance: 91,
      accessibility: 84,
      bestPractices: 100,
      seo: 50,
      lcpMs: 2179,
      clsScore: 0.012,
      tbtMs: 120,
      fcpMs: 1500,
      ttfbMs: 103,
      transferBytes: 512_345,
      requests: 42,
    });
  });

  it('eksik/geçersiz değerler null; diagnostics yoksa network-requests öğe sayısı', () => {
    const lhr: LhrLike = {
      categories: { performance: { score: null }, seo: { score: Number.NaN } },
      audits: { 'largest-contentful-paint': {}, 'network-requests': { details: { items: [{}, {}, {}] } } },
    };
    const m = extractPageMetrics(lhr, target('/p/1', 'product'));
    expect(m).toMatchObject({ performance: null, accessibility: null, seo: null, lcpMs: null, clsScore: null, requests: 3 });
  });

  it('medyan: tek, çift ve null içeren listeler', () => {
    expect(median([90, 10, 50])).toBe(50);
    expect(median([10, 20, 31, 40])).toBe(26);
    expect(median([null, 70, null])).toBe(70);
    expect(median([null])).toBeNull();
  });
});

describe('ölçülecek sayfaların seçimi', () => {
  const candidates: PageCandidate[] = [
    { url: `${ORIGIN}/`, template: 'other', source: 'home' },
    { url: `${ORIGIN}/p/1`, template: 'product', source: 'link' },
    { url: `${ORIGIN}/p/2`, template: 'product', source: 'link' },
    { url: `${ORIGIN}/c/1`, template: 'category', source: 'link' },
    { url: `${ORIGIN}/cart`, template: 'cart', source: 'probe' },
    { url: `${ORIGIN}/checkout`, template: 'checkout', source: 'probe' },
    { url: `${ORIGIN}/account`, template: 'account', source: 'link' },
    { url: `${ORIGIN}/about`, template: 'other', source: 'link' },
  ];
  const scans: PageScan[] = candidates.map((c) => pageScan(c.url, c.template, []));

  it('tam mod: ana sayfa önce, şablon başına 1, en çok 5; ana sayfa "other" şablonunu temsil eder', () => {
    const picked = selectMetricTargets(candidates, scans, 5);
    expect(picked.map((t) => t.url.replace(ORIGIN, ''))).toEqual(['/', '/p/1', '/c/1', '/cart', '/checkout']);
    expect(picked[0]?.isHome).toBe(true);
    expect(picked.slice(1).every((t) => !t.isHome)).toBe(true);
    expect(selectMetricTargets(candidates, scans, 10).map((t) => t.url.replace(ORIGIN, ''))).not.toContain('/about');
  });

  it('hızlı mod: yalnız ana sayfa; taranamayan sayfa ölçülmez', () => {
    expect(selectMetricTargets(candidates, scans, 1).map((t) => t.url)).toEqual([`${ORIGIN}/`]);
    const blockedProduct = scans.map((s) => (s.url.endsWith('/p/1') ? { ...s, status: 'blocked' as const } : s));
    expect(selectMetricTargets(candidates, blockedProduct, 5).map((t) => t.url.replace(ORIGIN, ''))).toEqual(['/', '/p/2', '/c/1', '/cart', '/checkout']);
    expect(selectMetricTargets(candidates, scans, 0)).toEqual([]);
  });
});

describe('süre bütçeli ölçüm döngüsü (Lighthouse mock)', () => {
  const targets = [target('/', 'other', true), target('/p/1', 'product'), target('/c/1', 'category')];

  it('bütçe yetiyorsa hepsi ölçülür, özet sayfaların medyanı', async () => {
    const deps = clockedDeps(300_000, 15_000, (url) => fakeLhr(url.endsWith('/') ? 0.5 : url.includes('/p/') ? 0.9 : 0.7));
    const m = await runMetricsLoop(targets, deps);
    expect(m).toMatchObject({ status: 'complete', planned: 3, measured: 3, skippedForTime: 0, notes: [] });
    expect(m.summary).toEqual({ performance: 70, seo: 50, bestPractices: 100 });
    expect(deps.measure).toHaveBeenCalledTimes(3);
  });

  it('kalan bütçe sayfa payının altına inince kalan sayfalar atlanır: "partial"', async () => {
    const deps = clockedDeps(METRICS_PAGE_BUDGET_MS * 2 + 5_000, 15_000);
    const m = await runMetricsLoop(targets, deps);
    expect(m).toMatchObject({ status: 'partial', planned: 3, measured: 2, skippedForTime: 1 });
    expect(m.notes.at(-1)).toContain('1 sayfa ölçülmedi');
  });

  it('bütçe baştan yetmiyorsa Lighthouse hiç çağrılmaz: "skipped"', async () => {
    const deps = clockedDeps(METRICS_PAGE_BUDGET_MS - 1, 15_000);
    const m = await runMetricsLoop(targets, deps);
    expect(m).toMatchObject({ status: 'skipped', measured: 0, skippedForTime: 3 });
    expect(deps.measure).not.toHaveBeenCalled();
  });

  it('sayfa hatası ve Lighthouse runtimeError not düşer, döngü sürer; süre aşımı döngüyü durdurur', async () => {
    const deps = clockedDeps(300_000, 10_000, (url) => {
      if (url.endsWith('/p/1')) return fakeLhr(0.9, { runtimeError: { code: 'NO_FCP' } });
      if (url.endsWith('/c/1')) throw new Error('ağ hatası');
      return fakeLhr();
    });
    const m = await runMetricsLoop([...targets, target('/cart', 'cart')], deps);
    expect(m).toMatchObject({ status: 'partial', measured: 2, skippedForTime: 0 });
    expect(m.notes).toEqual([`${ORIGIN}/p/1: Lighthouse NO_FCP`, `${ORIGIN}/c/1: ağ hatası`]);

    const timeoutDeps = clockedDeps(300_000, 10_000, () => {
      throw new MetricsRunError('ölçüm 45 sn içinde bitmedi', true);
    });
    const stopped = await runMetricsLoop(targets, timeoutDeps);
    expect(stopped).toMatchObject({ status: 'skipped', measured: 0, skippedForTime: 2 });
    expect(timeoutDeps.measure).toHaveBeenCalledTimes(1);
  });

  it('her ölçüm kalan bütçeyle sınırlı zaman aşımıyla çağrılır (en çok 45 sn)', async () => {
    const deps = clockedDeps(40_000, 1_000);
    await runMetricsLoop([target('/', 'other', true)], deps);
    expect(deps.measure.mock.calls[0]?.[1]).toBe(40_000);
    const roomy = clockedDeps(300_000, 1_000);
    await runMetricsLoop([target('/', 'other', true)], roomy);
    expect(roomy.measure.mock.calls[0]?.[1]).toBe(45_000);
  });
});

describe('runner süresi daralınca', () => {
  it('önce metrik bütçesi kısılır, axe süresi korunur; runner kalan süresi yetmezse axe de daralır', () => {
    const full = scanProfile('full', DEFAULT_SCAN_LIMITS);
    expect(withMaxMs(full, 600_000)).toBe(full);
    expect(withMaxMs(full, 400_000)).toMatchObject({ maxMs: 360_000, metricsMaxMs: 40_000 });
    expect(withMaxMs(full, 200_000)).toMatchObject({ maxMs: 200_000, metricsMaxMs: 0 });
    expect(jobProfile('full', DEFAULT_SCAN_LIMITS, 20 * 60_000)).toMatchObject({ maxMs: 360_000, metricsMaxMs: 120_000 });
  });
});

describe('profil ve ortam', () => {
  it('hızlı modda yalnız ana sayfa, en çok 60 sn; tam mod en çok 5 sayfa, ayrı 120 sn bütçe; SCAN_METRICS=0 kapatır', () => {
    const quick = scanProfile('quick', DEFAULT_SCAN_LIMITS);
    expect(quick).toMatchObject({ maxMs: 60_000, metricsPages: 1, metricsMaxMs: 60_000 });
    expect(metricsDisabledNote(quick, {})).toBeNull();
    expect(metricsDisabledNote(quick, { SCAN_METRICS: '0' })).toBe('Metrik ölçümü kapalı.');
    expect(scanProfile('quick', envLimits({ SCAN_METRICS_MAX_MS: '0' })).metricsMaxMs).toBe(0);
    const full = scanProfile('full', DEFAULT_SCAN_LIMITS);
    expect(full).toMatchObject({ maxMs: 360_000, metricsPages: 5, metricsMaxMs: 120_000 });
    expect(totalMaxMs(full)).toBe(480_000);
    expect(metricsDisabledNote(full, {})).toBeNull();
    expect(metricsDisabledNote(full, { SCAN_METRICS: '0' })).toBe('Metrik ölçümü kapalı.');
    expect(metricsDisabledNote(scanProfile('full', envLimits({ SCAN_METRICS_MAX_MS: '0' })), {})).toBe('Metrik ölçümü için süre bütçesi yok.');
    expect(envLimits({ SCAN_METRICS_MAX_MS: '90000' }).SCAN_METRICS_MAX_MS).toBe(90_000);
    expect(() => envLimits({ SCAN_METRICS_MAX_MS: '-1' })).toThrow(/SCAN_METRICS_MAX_MS/);
    expect(metricsEnabled({})).toBe(true);
    expect(metricsEnabled({ SCAN_METRICS: '0' })).toBe(false);
    expect(metricsEnabled({ SCAN_METRICS: 'off' })).toBe(false);
    expect(metricsEnabled({ SCAN_METRICS: '1' })).toBe(true);
  });
});

const withSamples = (v: RuleViolation, n: number): RuleViolation => ({
  ...v,
  nodeCount: n,
  samples: Array.from({ length: n }, (_, i) => ({ target: `#n${i}`, html: `<b id="n${i}">`, failureSummary: 'fix' })),
});

function reportWith(metrics?: ReportMetrics) {
  const scans = [
    pageScan(`${ORIGIN}/`, 'other', [withSamples(violation('color-contrast', 'serious', ['1.4.3']), 5), violation('region', 'moderate', [])]),
    pageScan(`${ORIGIN}/p/1`, 'product', [withSamples(violation('image-alt', 'critical'), 2)]),
    { ...pageScan(`${ORIGIN}/cart`, 'cart', []), status: 'error' as const, error: 'timeout' },
  ];
  return buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans, requestsMade: 4, metrics });
}

async function measuredMetrics(): Promise<ReportMetrics> {
  const deps = clockedDeps(METRICS_PAGE_BUDGET_MS + 5_000, 15_000);
  return runMetricsLoop([target('/', 'other', true), target('/p/1', 'product')], deps);
}

describe('rapor: sayfa bazlı bulgular ve metrikler', () => {
  it('her sayfada findings garanti: kural, etki, kategori, sayı, en çok 3 örnek {selector, html}', () => {
    const r = reportWith();
    expect(r.pages.map((p) => p.findings.length)).toEqual([2, 1, 0]);
    const contrast = r.pages[0]?.findings[0];
    expect(contrast).toMatchObject({ ruleId: 'color-contrast', impact: 'serious', category: 'wcag', count: 5 });
    expect(contrast?.samples).toHaveLength(3);
    expect(contrast?.samples[0]).toEqual({ selector: '#n0', html: '<b id="n0">' });
  });

  it('metrik verilmezse "disabled"; verilirse rapora ve sonuç gövdesine aynen girer, Markdown "metrics partial" der', async () => {
    expect(reportWith().metrics).toMatchObject({ status: 'disabled', pages: [], summary: { performance: null } });
    const metrics = await measuredMetrics();
    expect(metrics.status).toBe('partial');
    const r = reportWith(metrics);
    expect(r.metrics).toEqual(metrics);
    const payload = completedPayload(r);
    expect(payload.metrics).toEqual(metrics);
    expect(payload.truncated).toBe(false);
    const md = renderMarkdown(r);
    expect(md).toContain('## Sayfa metrikleri (Lighthouse, mobile, simulate): KISMİ (metrics partial), 1/2 sayfa');
    expect(md).toContain('| Ana sayfa |');
  });

  it('boyut sınırında önce sayfa örnekleri kırpılır; sayfalar, bulgu sayıları ve metrikler kalır', async () => {
    const metrics = await measuredMetrics();
    // 20 ürün sayfası, her birinde ~250 KB örnek: sayfa örnekleri sınırı aşar; toplu bulgu yalnız 3 örnek tutar.
    const bigHtml = `<img data-x="${'z'.repeat(250_000)}">`;
    const scans = Array.from({ length: 20 }, (_, i) =>
      pageScan(`${ORIGIN}/p/${i}`, 'product', [{ ...violation('image-alt', 'critical'), nodeCount: 2, samples: [{ target: `#p${i}`, html: bigHtml, failureSummary: '' }] }]),
    );
    const r = buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans, requestsMade: 20, metrics });
    expect(Buffer.byteLength(JSON.stringify(r))).toBeGreaterThan(MAX_RESULT_BYTES);
    const payload = completedPayload(r);
    expect(payload.truncated).toBe(true);
    expect(payload.report.pages).toHaveLength(20);
    expect(payload.report.pages[1]?.findings).toEqual([{ ruleId: 'image-alt', impact: 'critical', category: 'wcag', engines: ['axe'], confirmedBy: 1, scoreEligible: true, count: 2, samples: [] }]);
    expect(payload.report.pages[1]?.violations[0]?.nodeCount).toBe(2);
    expect(payload.report.findings[0]?.samples.length).toBeGreaterThan(0);
    expect(payload.report.pages.every((p) => p.violations.every((v) => v.samples.length === 0))).toBe(true);
    expect(payload.metrics).toEqual(metrics);
    expect(payload.report.metrics).toEqual(metrics);
  });
});
