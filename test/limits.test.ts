import { describe, expect, it } from 'vitest';
import { ClaimedJobSchema, completedPayload } from '../src/api-client.js';
import { createBudget } from '../src/budget.js';
import { planPages, selectQuick } from '../src/plan.js';
import { buildReport, type ScanRunInfo } from '../src/report.js';
import { envLimits, scanProfile } from '../src/scan-limits.js';
import { runScanLoop, type ViewportSession } from '../src/scan-loop.js';
import { jobProfile, planLimits, DEFAULT_SCAN_LIMITS } from '../src/runner-core.js';
import type { PageCandidate, PageScan, Template, ViewportName } from '../src/types.js';
import { fakeDiscovery, pageScan, violation } from './fixtures.js';

const ORIGIN = 'https://magaza.com';
const cand = (path: string, template: Template, source: PageCandidate['source'] = 'link'): PageCandidate => ({ url: `${ORIGIN}${path}`, template, source });

/** discover/selectCandidates çıktı sırası: şablon sırası (product, category, cart, checkout, account, other). */
const FULL_SELECTION: PageCandidate[] = [
  cand('/p/1', 'product'), cand('/p/2', 'product'), cand('/p/3', 'product'),
  cand('/c/1', 'category'), cand('/c/2', 'category'), cand('/c/3', 'category'),
  cand('/sepet', 'cart', 'probe'),
  cand('/odeme', 'checkout', 'probe'),
  cand('/hesap/giris', 'account'), cand('/hesap/kayit', 'account'),
  cand('/', 'other', 'home'), cand('/hakkimizda', 'other'), cand('/iletisim', 'other'),
];

/** Sahte saat: her sayfa taraması `stepMs` ilerletir. */
function fakeClock() {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

function fakeSessions(clock: ReturnType<typeof fakeClock>, stepMs: number, status: (c: PageCandidate) => PageScan['status'] = () => 'scanned') {
  const opened: ViewportName[] = [];
  const openViewport = async (viewport: ViewportName): Promise<ViewportSession> => {
    opened.push(viewport);
    return {
      scan: async (c) => {
        clock.advance(stepMs);
        const scan = pageScan(c.url, c.template, [violation('image-alt', 'critical')], [], viewport);
        return { ...scan, status: status(c) };
      },
      close: async () => undefined,
    };
  };
  return { openViewport, opened };
}

function runInfo(loop: { timeLimitHit: boolean; notScanned: number }, mode: ScanRunInfo['mode'] = 'full'): ScanRunInfo {
  const profile = scanProfile(mode, DEFAULT_SCAN_LIMITS);
  return {
    mode,
    limits: {
      maxMs: profile.maxMs, metricsMaxMs: profile.metricsMaxMs, maxPages: profile.maxPages, viewports: profile.viewports,
      timeLimitHit: loop.timeLimitHit, pageLimitHit: false, candidatesBeforeCap: 5, notScannedDueToTime: loop.notScanned,
    },
  };
}

describe('süre sınırı: kısmi sonuç', () => {
  it('bütçe bitince yeni sayfaya başlamaz; rapor completed, scoreReliable=false, scoreCaveat "süre sınırı nedeniyle N sayfa tarandı"', async () => {
    const clock = fakeClock();
    const budget = createBudget(12_000, clock.now);
    const { openViewport, opened } = fakeSessions(clock, 3_000);
    const candidates = FULL_SELECTION.slice(0, 5);
    const loop = await runScanLoop(candidates, ['desktop', 'mobile'], { openViewport, budget });

    // 12 sn bütçe, sayfa 3 sn, yeni sayfa için en az 5 sn gerekir: 0->3->6->(kalan 3 sn) dur.
    expect(loop.scans).toHaveLength(3);
    expect(loop).toMatchObject({ planned: 10, timeLimitHit: true, notScanned: 7 });
    expect(opened).toEqual(['desktop']);

    const report = buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans: loop.scans, requestsMade: 5, run: runInfo(loop) });
    expect(report.scoreCaveat).toContain('Süre sınırı nedeniyle 3 sayfa tarandı');
    expect(report.scoreCaveat).toContain('planlanan 10');
    expect(report.summary.scoreReliable).toBe(false);
    expect(report.score).not.toBeNull();
    expect(report.quality).toMatchObject({ pageViewportsPlanned: 10, scanned: 3, notScannedDueToTime: 7, errorRate: 0 });
    expect(report.limits.timeLimitHit).toBe(true);

    const payload = completedPayload(report);
    expect(payload).toMatchObject({ status: 'completed', mode: 'full', scoreReliable: false, pagesScanned: 3 });
    expect(payload.summary.scoreCaveat).toContain('Süre sınırı');
  });

  it('sayfa yarıdayken bütçe biterse (oturum null döner) sayfa rapora girmez, kısmi işaretlenir', async () => {
    const clock = fakeClock();
    const budget = createBudget(60_000, clock.now);
    let calls = 0;
    const openViewport = async (): Promise<ViewportSession> => ({
      scan: async (c) => (++calls === 2 ? null : pageScan(c.url, c.template, [])),
      close: async () => undefined,
    });
    const loop = await runScanLoop(FULL_SELECTION.slice(0, 3), ['desktop'], { openViewport, budget });
    expect(loop.scans.map((s) => s.url)).toEqual([`${ORIGIN}/p/1`]);
    expect(loop).toMatchObject({ timeLimitHit: true, notScanned: 2 });
  });

  it('süre yeterliyse sınır işaretlenmez ve skor güvenilir kalır', async () => {
    const clock = fakeClock();
    const { openViewport, opened } = fakeSessions(clock, 1_000);
    const loop = await runScanLoop(FULL_SELECTION.slice(0, 3), ['desktop', 'mobile'], { openViewport, budget: createBudget(60_000, clock.now) });
    expect(loop).toMatchObject({ planned: 6, timeLimitHit: false, notScanned: 0 });
    expect(opened).toEqual(['desktop', 'mobile']);
    const report = buildReport({ target: ORIGIN, startedAt: new Date(), discovery: fakeDiscovery(ORIGIN), scans: loop.scans, requestsMade: 5, run: runInfo(loop) });
    expect(report.scoreCaveat).toBeNull();
    expect(report.summary.scoreReliable).toBe(true);
  });

  it('devre kesici korunur: art arda 3 engelden sonra kalan sayfalar istenmeden atlanır', async () => {
    const clock = fakeClock();
    const requested: string[] = [];
    const openViewport = async (viewport: ViewportName): Promise<ViewportSession> => ({
      scan: async (c) => {
        requested.push(c.url);
        return { ...pageScan(c.url, c.template, [], [], viewport), status: 'blocked' };
      },
      close: async () => undefined,
    });
    const loop = await runScanLoop(FULL_SELECTION.slice(0, 5), ['desktop'], { openViewport, budget: createBudget(60_000, clock.now) });
    expect(requested).toHaveLength(3);
    expect(loop.scans.map((s) => s.status)).toEqual(['blocked', 'blocked', 'blocked', 'skipped', 'skipped']);
  });
});

describe('sayfa sınırı', () => {
  it('sayfa×görünüm SCAN_MAX_PAGES (20) aşılmaz; ana sayfa önce, şablonlar arasında round-robin', () => {
    const plan = planPages(FULL_SELECTION, 2, 20);
    expect(plan.candidates).toHaveLength(10);
    expect(plan).toMatchObject({ candidatesBeforeCap: 13, pageLimitHit: true });
    expect(plan.candidates[0]?.source).toBe('home');
    expect(new Set(plan.candidates.map((c) => c.template))).toEqual(new Set(['other', 'product', 'category', 'cart', 'checkout', 'account']));
    // İlk tur: her şablondan birer sayfa (süre sınırı kuyruğu keserse çeşitlilik korunur).
    expect(plan.candidates.slice(0, 7).map((c) => c.template)).toEqual(['other', 'product', 'category', 'cart', 'checkout', 'account', 'other']);
    expect(planPages(FULL_SELECTION, 2, 6).candidates.map((c) => c.url.replace(ORIGIN, ''))).toEqual(['/', '/p/1', '/c/1']);
  });

  it('sınırın altındaysa kırpmaz', () => {
    const plan = planPages(FULL_SELECTION.slice(0, 4), 2, 20);
    expect(plan).toMatchObject({ pageLimitHit: false, candidatesBeforeCap: 4 });
    expect(plan.candidates).toHaveLength(4);
  });

  it('SCAN_MAX_PAGES / SCAN_MAX_MS ortamdan okunur, varsayılan 20 / 6 dk; geçersiz değer açık hata', () => {
    expect(envLimits({})).toEqual({ SCAN_MAX_MS: 360_000, SCAN_MAX_PAGES: 20, SCAN_METRICS_MAX_MS: 120_000 });
    expect(envLimits({ SCAN_MAX_MS: '', SCAN_MAX_PAGES: ' ' })).toEqual({ SCAN_MAX_MS: 360_000, SCAN_MAX_PAGES: 20, SCAN_METRICS_MAX_MS: 120_000 });
    const limits = envLimits({ SCAN_MAX_MS: '120000', SCAN_MAX_PAGES: '7' });
    expect(scanProfile('full', limits)).toMatchObject({ maxMs: 120_000, maxPages: 7, viewports: ['desktop', 'mobile'] });
    expect(planPages(FULL_SELECTION, 2, 7).candidates).toHaveLength(3);
    expect(() => envLimits({ SCAN_MAX_PAGES: 'yirmi' })).toThrow(/SCAN_MAX_PAGES/);
    expect(() => envLimits({ SCAN_MAX_MS: '500' })).toThrow(/SCAN_MAX_MS/);
  });

  it('runner kalan süresi azsa site süre sınırı daralır (timeout yerine kısmi sonuç)', () => {
    expect(jobProfile('full', DEFAULT_SCAN_LIMITS, 20 * 60_000).maxMs).toBe(360_000);
    expect(jobProfile('full', DEFAULT_SCAN_LIMITS, 4 * 60_000).maxMs).toBe(4 * 60_000 - 30_000);
    expect(jobProfile('quick', DEFAULT_SCAN_LIMITS, 4 * 60_000).maxMs).toBe(60_000);
  });
});

describe('plan kotası (claim pagesPerScan × viewports)', () => {
  const ENV_100 = { SCAN_MAX_MS: 30 * 60_000, SCAN_MAX_PAGES: 100, SCAN_METRICS_MAX_MS: 120_000 };

  it('kota yoksa (eski API) ortam sınırları aynen kalır', () => {
    expect(planLimits({}, DEFAULT_SCAN_LIMITS)).toEqual(DEFAULT_SCAN_LIMITS);
    expect(jobProfile('full', DEFAULT_SCAN_LIMITS, 20 * 60_000)).toMatchObject({ maxPages: 20, maxMs: 360_000, viewports: ['desktop', 'mobile'] });
  });

  it('SCAN_MAX_PAGES = min(sayfa × görünüm, ortam tavanı); SCAN_MAX_MS = min(ortam, 90 sn + 15 sn × sayfa×görünüm)', () => {
    // Deneme/starter 20×2 = 40, ortam 20 -> 20; süre 90 + 15×20 = 390 sn > 360 sn ortam -> 360 sn.
    expect(planLimits({ pagesPerScan: 20, viewports: 2 }, DEFAULT_SCAN_LIMITS)).toMatchObject({ SCAN_MAX_PAGES: 20, SCAN_MAX_MS: 360_000 });
    // Free 3×1 = 3; süre 90 + 45 = 135 sn.
    expect(planLimits({ pagesPerScan: 3, viewports: 1 }, DEFAULT_SCAN_LIMITS)).toMatchObject({ SCAN_MAX_PAGES: 3, SCAN_MAX_MS: 135_000 });
    // Growth 50×2 = 100, ortam 100 -> 100; süre 90 + 1500 = 1590 sn < 30 dk.
    expect(planLimits({ pagesPerScan: 50, viewports: 2 }, ENV_100)).toMatchObject({ SCAN_MAX_PAGES: 100, SCAN_MAX_MS: 1_590_000 });
    // Starter 20×2 = 40 < ortam 100; süre 90 + 600 = 690 sn.
    expect(planLimits({ pagesPerScan: 20, viewports: 2 }, ENV_100)).toMatchObject({ SCAN_MAX_PAGES: 40, SCAN_MAX_MS: 690_000 });
    // Metrik bütçesi kotadan bağımsız.
    expect(planLimits({ pagesPerScan: 3, viewports: 1 }, DEFAULT_SCAN_LIMITS).SCAN_METRICS_MAX_MS).toBe(120_000);
  });

  it('jobProfile kotayı uygular; viewports 1 ise gelişmiş tarama yalnız masaüstü', () => {
    expect(jobProfile('full', DEFAULT_SCAN_LIMITS, 20 * 60_000, { pagesPerScan: 3, viewports: 1 })).toMatchObject({
      mode: 'full',
      maxPages: 3,
      maxMs: 135_000,
      viewports: ['desktop'],
    });
    expect(jobProfile('full', ENV_100, 40 * 60_000, { pagesPerScan: 20, viewports: 2 })).toMatchObject({ maxPages: 40, maxMs: 690_000, viewports: ['desktop', 'mobile'] });
    // Hızlı mod kendi tavanını (60 sn, 3 sayfa) korur.
    expect(jobProfile('quick', DEFAULT_SCAN_LIMITS, 20 * 60_000, { pagesPerScan: 3, viewports: 1 })).toMatchObject({ maxPages: 3, maxMs: 60_000, viewports: ['desktop'] });
    // Runner'ın kalan süresi yine son sözü söyler.
    expect(jobProfile('full', ENV_100, 5 * 60_000, { pagesPerScan: 50, viewports: 2 }).maxMs).toBe(5 * 60_000 - 30_000);
  });

  it('claim yanıtı: pagesPerScan 1..100, viewports 1..2; aralık dışı/bozuk değer yok sayılır', () => {
    expect(ClaimedJobSchema.parse({ id: 'a', host: 'magaza.com', pagesPerScan: 50, viewports: 2 })).toMatchObject({ pagesPerScan: 50, viewports: 2 });
    const bad = ClaimedJobSchema.parse({ id: 'a', host: 'magaza.com', pagesPerScan: 500, viewports: 3 });
    expect(bad.pagesPerScan).toBeUndefined();
    expect(bad.viewports).toBeUndefined();
    expect(ClaimedJobSchema.parse({ id: 'a', host: 'magaza.com', pagesPerScan: 2.5, viewports: '2' }).pagesPerScan).toBeUndefined();
  });
});

describe('hızlı mod', () => {
  it('profil: yalnız masaüstü, en çok 60 sn, ana sayfa + 2 şablon sayfası', () => {
    expect(scanProfile('quick', DEFAULT_SCAN_LIMITS)).toMatchObject({ mode: 'quick', maxMs: 60_000, maxPages: 3, viewports: ['desktop'], probeFunnel: false });
    expect(scanProfile('quick', { SCAN_MAX_MS: 30_000, SCAN_MAX_PAGES: 20, SCAN_METRICS_MAX_MS: 120_000 }).maxMs).toBe(30_000);
  });

  it('sayfa seçimi: ana sayfa + farklı şablonlardan ürün ve kategori', () => {
    const picked = selectQuick(FULL_SELECTION, 2);
    expect(picked.map((c) => c.url.replace(ORIGIN, ''))).toEqual(['/', '/p/1', '/c/1']);
    const plan = planPages(picked, 1, 3);
    expect(plan.pageLimitHit).toBe(false);
    expect(plan.candidates).toHaveLength(3);
  });

  it('ürün yoksa öncelik sırasında sonraki şablon (kategori, sepet); diğer sayfalar seçilmez', () => {
    const noProduct = FULL_SELECTION.filter((c) => c.template !== 'product');
    expect(selectQuick(noProduct, 2).map((c) => c.template)).toEqual(['other', 'category', 'cart']);
  });

  it('tek şablon varsa aynı şablondan tamamlar; hiç şablon yoksa yalnız ana sayfa', () => {
    const onlyProducts = FULL_SELECTION.filter((c) => c.template === 'product' || c.source === 'home');
    expect(selectQuick(onlyProducts, 2).map((c) => c.url.replace(ORIGIN, ''))).toEqual(['/', '/p/1', '/p/2']);
    const homeOnly = FULL_SELECTION.filter((c) => c.template === 'other');
    expect(selectQuick(homeOnly, 2).map((c) => c.source)).toEqual(['home']);
  });

  it('rapor ve sonuç gövdesi aynı biçimde, mode: "quick"', () => {
    const scans = [pageScan(`${ORIGIN}/`, 'other', []), pageScan(`${ORIGIN}/p/1`, 'product', [violation('image-alt', 'critical')])];
    const report = buildReport({ target: ORIGIN, startedAt: new Date(), discovery: fakeDiscovery(ORIGIN), scans, requestsMade: 4, run: runInfo({ timeLimitHit: false, notScanned: 0 }, 'quick') });
    expect(report.mode).toBe('quick');
    expect(report.limits).toMatchObject({ maxMs: 60_000, maxPages: 3, viewports: ['desktop'] });
    expect(completedPayload(report)).toMatchObject({ status: 'completed', mode: 'quick', pagesScanned: 2 });
  });
});
