import { describe, expect, it } from 'vitest';
import { createApiClient } from '../src/api-client.js';
import { createProgressReporter, type ProgressPayload } from '../src/progress.js';
import { withUploadedShots } from '../src/report.js';
import { createShotCollector, type Capturer } from '../src/shot-collector.js';
import {
  cropClip,
  findingShotName,
  homeShotName,
  MAX_SHOT_BYTES,
  SHOT_NAME_PATTERN,
  shotsProfile,
  withinSize,
  type ShotFile,
} from '../src/shot-math.js';
import { uploadShots } from '../src/shot-upload.js';
import type { RuleViolation } from '../src/types.js';
import { fakeReport, violation } from './fixtures.js';
import { startMockApi } from './mock-api.js';

const TOKEN = 'test-runner-token-0123456789';
const DESKTOP = { width: 1280, height: 800 };
const MOBILE = { width: 390, height: 844 };

describe('cropClip: öğeyi ortalayan 800×450, görünüm alanına sığar', () => {
  it('küçük öğe ortada', () => {
    expect(cropClip({ x: 600, y: 385, width: 80, height: 30 }, DESKTOP)).toEqual({ x: 240, y: 175, width: 800, height: 450 });
  });

  it('kırpmadan büyük öğe: sol üst köşe (kenar boşluğuyla) görünür', () => {
    expect(cropClip({ x: 300, y: 100, width: 900, height: 700 }, DESKTOP)).toEqual({ x: 276, y: 76, width: 800, height: 450 });
  });

  it('kenara yapışık öğe: kırpma görünüm alanı dışına taşmaz', () => {
    expect(cropClip({ x: 0, y: 0, width: 50, height: 20 }, DESKTOP)).toEqual({ x: 0, y: 0, width: 800, height: 450 });
    expect(cropClip({ x: 1250, y: 780, width: 30, height: 20 }, DESKTOP)).toEqual({ x: 480, y: 350, width: 800, height: 450 });
  });

  it('mobilde genişlik görünüm alanını aşmaz (390)', () => {
    expect(cropClip({ x: 10, y: 300, width: 370, height: 60 }, MOBILE)).toEqual({ x: 0, y: 105, width: 390, height: 450 });
  });

  it('kesirli koordinatlar tam sayıya iner; sonuç hep görünüm içinde', () => {
    const clip = cropClip({ x: 10.6, y: 20.4, width: 33.3, height: 12.2 }, DESKTOP);
    expect(clip).not.toBeNull();
    const c = clip!;
    expect([c.x, c.y, c.width, c.height].every(Number.isInteger)).toBe(true);
    expect(c.x + c.width).toBeLessThanOrEqual(DESKTOP.width);
    expect(c.y + c.height).toBeLessThanOrEqual(DESKTOP.height);
  });

  it('boyutsuz, görünüm dışı ya da sayı olmayan öğe: null', () => {
    expect(cropClip({ x: 10, y: 10, width: 0, height: 20 }, DESKTOP)).toBeNull();
    expect(cropClip({ x: 10, y: 900, width: 50, height: 20 }, DESKTOP)).toBeNull();
    expect(cropClip({ x: -100, y: 10, width: 50, height: 20 }, DESKTOP)).toBeNull();
    expect(cropClip({ x: Number.NaN, y: 10, width: 50, height: 20 }, DESKTOP)).toBeNull();
  });
});

describe('boyut merdiveni ve adlar', () => {
  const bytes = (n: number): Uint8Array => new Uint8Array(n);

  it('hedefe ilk sığan basamak seçilir; sığmazsa yükleme sınırındaki son basamak; o da yoksa null', async () => {
    const ladder = [{ quality: 80, maxHeight: 4000 }, { quality: 65, maxHeight: 3000 }, { quality: 50, maxHeight: 2000 }];
    const sizes = new Map([[80, 900_000], [65, 350_000], [50, 200_000]]);
    const tried: number[] = [];
    const pick = await withinSize(async (a) => { tried.push(a.quality); return bytes(sizes.get(a.quality)!); }, ladder);
    expect(pick?.byteLength).toBe(350_000);
    expect(tried).toEqual([80, 65]);

    expect((await withinSize(async () => bytes(600_000), ladder))?.byteLength).toBe(600_000);
    expect(await withinSize(async () => bytes(MAX_SHOT_BYTES + 1), ladder)).toBeNull();
    expect(await withinSize(async () => null, ladder)).toBeNull();
  });

  it('ad deseni API ile aynı: ana sayfa ve kural kırpması; geçersiz kural kimliği null', () => {
    expect(homeShotName('desktop')).toBe('home-desktop.jpg');
    expect(findingShotName('image-alt')).toBe('f-image-alt.jpg');
    expect(findingShotName('../etc')).toBeNull();
    expect(SHOT_NAME_PATTERN.test('home-tablet.jpg')).toBe(false);
  });

  it('SCAN_SHOTS_MAX_MS: varsayılan 20 sn, 0 kapalı, geçersiz değer hata; hızlı mod 6 kırpma', () => {
    expect(shotsProfile('quick', {})).toEqual({ maxMs: 20_000, maxFindingShots: 6 });
    expect(shotsProfile('full', { SCAN_SHOTS_MAX_MS: '' }).maxMs).toBe(20_000);
    expect(shotsProfile('full', { SCAN_SHOTS_MAX_MS: '0' }).maxMs).toBe(0);
    expect(shotsProfile('full', {}).maxFindingShots).toBeGreaterThan(6);
    expect(() => shotsProfile('full', { SCAN_SHOTS_MAX_MS: '-5' })).toThrow(/SCAN_SHOTS_MAX_MS/);
  });
});

/** Sahte çekim: her iş `cost` ms sürer (sahte saat); verilen süre yetmezse Playwright gibi zaman aşımı (null). */
function fakeCapturer(costs: { home: number; crop: number }) {
  let t = 0;
  const calls: string[] = [];
  const work = async (label: string, cost: number, timeoutMs: number): Promise<Uint8Array | null> => {
    calls.push(label);
    t += Math.min(cost, timeoutMs);
    return cost > timeoutMs ? null : new Uint8Array(1_000);
  };
  const capturer: Capturer<'page'> = {
    home: (_p, vp, ms) => work(`home:${vp}`, costs.home, ms),
    homeResized: (_p, vp, ms) => work(`resized:${vp}`, costs.home, ms),
    crop: (_p, selectors, ms) => work(`crop:${selectors.join('|')}`, costs.crop, ms),
  };
  return { capturer, calls, now: () => t };
}

const withSample = (v: RuleViolation, target: string): RuleViolation => ({ ...v, samples: [{ target, html: '<x>', failureSummary: '' }] });

const VIOLATIONS: RuleViolation[] = [
  withSample(violation('color-contrast', 'serious', ['1.4.3']), '.fiyat'),
  withSample(violation('image-alt', 'critical', ['1.1.1']), 'img.hero'),
  withSample(violation('link-name', 'serious', ['2.4.4']), 'a.ikon'),
  withSample(violation('label', 'critical', ['1.3.1']), '#eposta'),
  withSample(violation('region', 'moderate', []), 'main'), // best-practice: kırpılmaz
  withSample({ ...violation('ibm-input-label', 'serious', ['1.3.1']), scoreEligible: false }, '#x'), // skor dışı: kırpılmaz
];

describe('görüntü toplayıcısı: süre sınırı ve hızlı mod', () => {
  it('hızlı mod: ana sayfa (masaüstü + yeniden boyutlu mobil) ve etkiye göre sınır kadar kırpma', async () => {
    const f = fakeCapturer({ home: 1_000, crop: 300 });
    const c = createShotCollector({ profile: { maxMs: 20_000, maxFindingShots: 3 }, viewports: ['desktop'], capturer: f.capturer, now: f.now });
    await c.afterPage('page', { isHome: true, viewport: 'desktop', violations: VIOLATIONS });
    await c.afterPage('page', { isHome: false, viewport: 'desktop', violations: [withSample(violation('button-name', 'critical', ['4.1.2']), 'button')] });
    const r = c.result();
    expect(f.calls).toEqual(['home:desktop', 'resized:mobile', 'crop:img.hero', 'crop:#eposta', 'crop:.fiyat']);
    expect(r.refs.home).toEqual({ desktop: 'home-desktop.jpg', mobile: 'home-mobile.jpg' });
    expect(r.refs.findings).toEqual({ 'image-alt': 'f-image-alt.jpg', label: 'f-label.jpg', 'color-contrast': 'f-color-contrast.jpg' });
    expect(r.files.map((x) => x.name)).toHaveLength(5);
    expect(r.files.every((x) => x.contentType === 'image/jpeg')).toBe(true);
    expect(r.skipped).toBe(0);
  });

  it('kırpmaya bulgunun bütün örnek seçicileri gider (boşlar atılır)', async () => {
    const f = fakeCapturer({ home: 1, crop: 1 });
    const c = createShotCollector({ profile: shotsProfile('quick', {}), viewports: ['desktop'], capturer: f.capturer, now: f.now });
    const samples = ['', '.a', '.b'].map((target) => ({ target, html: '<x>', failureSummary: '' }));
    await c.afterPage('page', { isHome: false, viewport: 'desktop', violations: [{ ...violation('label', 'critical', ['1.3.1']), samples }] });
    expect(f.calls).toEqual(['crop:.a|.b']);
  });

  it('tam mod: mobil ana sayfa mobil oturumda çekilir (yeniden boyutlandırma yok); aynı kural ikinci kez çekilmez', async () => {
    const f = fakeCapturer({ home: 1_000, crop: 300 });
    const c = createShotCollector({ profile: shotsProfile('full', {}), viewports: ['desktop', 'mobile'], capturer: f.capturer, now: f.now });
    await c.afterPage('page', { isHome: true, viewport: 'desktop', violations: VIOLATIONS.slice(0, 1) });
    await c.afterPage('page', { isHome: true, viewport: 'mobile', violations: VIOLATIONS.slice(0, 1) });
    expect(f.calls).toEqual(['home:desktop', 'crop:.fiyat', 'home:mobile']);
  });

  it('20 sn sınırı: aşınca kalan görüntüler atlanır ve sayılır; kırpılamayan öğe atlanmış sayılmaz', async () => {
    const f = fakeCapturer({ home: 8_000, crop: 8_000 });
    const c = createShotCollector({ profile: { maxMs: 20_000, maxFindingShots: 40 }, viewports: ['desktop', 'mobile'], capturer: f.capturer, now: f.now });
    await c.afterPage('page', { isHome: true, viewport: 'desktop', violations: VIOLATIONS });
    await c.afterPage('page', { isHome: true, viewport: 'mobile', violations: [] });
    const r = c.result();
    // home 8 sn + image-alt 8 sn = 16 sn; label 4 sn'de zaman aşımı (20 sn); kalanlar (link-name, color-contrast, mobil ana sayfa) hiç denenmez.
    expect(f.calls).toEqual(['home:desktop', 'crop:img.hero', 'crop:#eposta']);
    expect(r.spentMs).toBe(20_000);
    expect(r.refs.home).toEqual({ desktop: 'home-desktop.jpg', mobile: null });
    expect(Object.keys(r.refs.findings)).toEqual(['image-alt']);
    expect(r.skipped).toBe(4);
  });

  it('site bütçesi bittiyse görüntü alınmaz; SCAN_SHOTS_MAX_MS=0 hiç çekmez', async () => {
    const f = fakeCapturer({ home: 100, crop: 100 });
    const c = createShotCollector({ profile: shotsProfile('full', {}), viewports: ['desktop'], capturer: f.capturer, now: f.now, siteRemainingMs: () => 0 });
    await c.afterPage('page', { isHome: true, viewport: 'desktop', violations: VIOLATIONS });
    expect(f.calls).toEqual([]);
    const off = createShotCollector({ profile: { maxMs: 0, maxFindingShots: 3 }, viewports: ['desktop'], capturer: f.capturer, now: f.now });
    await off.afterPage('page', { isHome: true, viewport: 'desktop', violations: VIOLATIONS });
    expect(f.calls).toEqual([]);
    expect(off.result().skipped).toBe(0);
  });

  it('çekim hatası taramayı bozmaz: o görüntü yok sayılır, sıradaki denenir', async () => {
    let t = 0;
    const capturer: Capturer<'page'> = {
      home: async () => { throw new Error('Target closed'); },
      homeResized: async () => null,
      crop: async () => { t += 10; return new Uint8Array(10); },
    };
    const c = createShotCollector({ profile: shotsProfile('full', {}), viewports: ['desktop', 'mobile'], capturer, now: () => t });
    await expect(c.afterPage('page', { isHome: true, viewport: 'desktop', violations: VIOLATIONS.slice(0, 2) })).resolves.toBeUndefined();
    expect(c.result().refs.home.desktop).toBeNull();
    expect(Object.keys(c.result().refs.findings)).toEqual(['image-alt', 'color-contrast']);
  });
});

describe('shotsSkipped olayı ve rapor alanları', () => {
  it('reporter.event: son aşamayla, aralık sınırına takılmadan events alanıyla gider', async () => {
    const sent: ProgressPayload[] = [];
    let t = 0;
    const r = createProgressReporter({ send: async (p) => { sent.push(p); }, hosts: ['magaza.com'], now: () => t });
    r.report({ stage: 'scanning', pagesDone: 2, pagesTotal: 4, currentUrl: null });
    t = 100;
    r.event('shotsSkipped', { count: 3, seconds: 20 });
    await r.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ stage: 'scanning', pagesDone: 2, pagesTotal: 4, events: [{ key: 'shotsSkipped', params: { count: 3, seconds: 20 } }] });
  });

  it('withUploadedShots: yüklenemeyen adlar null olur; özgün rapor değişmez', () => {
    const base = fakeReport('https://magaza.com');
    const withShots = {
      ...base,
      shots: { home: { desktop: 'home-desktop.jpg', mobile: 'home-mobile.jpg' } },
      findings: base.findings.map((f) => ({ ...f, shotKey: findingShotName(f.ruleId) })),
    };
    const out = withUploadedShots(withShots, new Set(['home-desktop.jpg', 'f-image-alt.jpg']));
    expect(out.shots.home).toEqual({ desktop: 'home-desktop.jpg', mobile: null });
    expect(out.findings.filter((f) => f.shotKey).map((f) => f.ruleId)).toEqual(['image-alt']);
    expect(withShots.shots.home.mobile).toBe('home-mobile.jpg');
  });

  it('buildReport: toplayıcı yoksa shots boş, bulgularda shotKey null', () => {
    const r = fakeReport('https://magaza.com');
    expect(r.shots).toEqual({ home: { desktop: null, mobile: null } });
    expect(r.findings.every((f) => f.shotKey === null)).toBe(true);
  });
});

describe('uploadShots (PUT .../assets/:name)', () => {
  const files: ShotFile[] = [
    { name: 'home-desktop.jpg', contentType: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2]) },
    { name: 'f-image-alt.jpg', contentType: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 3]) },
  ];

  it('X-Runner-Token ve içerik türüyle ham baytı gönderir', async () => {
    const api = await startMockApi({ token: TOKEN, jobs: [], assetStatus: 200 });
    try {
      const uploaded = await uploadShots(createApiClient({ baseUrl: api.baseUrl, token: TOKEN }), 'job-1', files, { maxMs: 10_000 });
      expect([...uploaded]).toEqual(['home-desktop.jpg', 'f-image-alt.jpg']);
      expect(api.assets()).toEqual([
        { jobId: 'job-1', name: 'home-desktop.jpg', contentType: 'image/jpeg', bytes: 5 },
        { jobId: 'job-1', name: 'f-image-alt.jpg', contentType: 'image/jpeg', bytes: 4 },
      ]);
    } finally {
      await api.close();
    }
  });

  it('uç yoksa (404, eski API) ilk hatada durur, hiçbir ad kalmaz', async () => {
    const api = await startMockApi({ token: TOKEN, jobs: [] });
    try {
      const uploaded = await uploadShots(createApiClient({ baseUrl: api.baseUrl, token: TOKEN }), 'job-1', files, { maxMs: 10_000 });
      expect(uploaded.size).toBe(0);
      expect(api.assetAttempts()).toBe(1);
    } finally {
      await api.close();
    }
  });

  it('süre bittiyse yükleme denenmez', async () => {
    const api = await startMockApi({ token: TOKEN, jobs: [], assetStatus: 200 });
    try {
      expect((await uploadShots(createApiClient({ baseUrl: api.baseUrl, token: TOKEN }), 'j', files, { maxMs: 0 })).size).toBe(0);
      expect(api.assetAttempts()).toBe(0);
    } finally {
      await api.close();
    }
  });
});

describe('runner: görüntüler sonuçtan önce yüklenir, rapor yalnız yüklenenleri gösterir', () => {
  const scanWithShots = async (url: string) => {
    const base = fakeReport(url);
    const report = {
      ...base,
      shots: { home: { desktop: 'home-desktop.jpg', mobile: 'home-mobile.jpg' } },
      findings: base.findings.map((f) => ({ ...f, shotKey: f.ruleId === 'image-alt' ? 'f-image-alt.jpg' : null })),
    };
    const shots: ShotFile[] = [
      { name: 'home-desktop.jpg', contentType: 'image/jpeg', bytes: new Uint8Array(8) },
      { name: 'f-image-alt.jpg', contentType: 'image/jpeg', bytes: new Uint8Array(8) },
    ];
    return { report, scannable: true, shots };
  };

  it.each([
    { assetStatus: 200, desktop: 'home-desktop.jpg', crop: 'f-image-alt.jpg' },
    { assetStatus: undefined, desktop: null, crop: null },
  ])('assets ucu $assetStatus', async ({ assetStatus, desktop, crop }) => {
    const { runRunner, DEFAULT_LIMITS } = await import('../src/runner-core.js');
    const { emptyLedger } = await import('../src/host-ledger.js');
    const api = await startMockApi({ token: TOKEN, jobs: [{ id: 'job-1', host: 'magaza.com' }], ...(assetStatus ? { assetStatus } : {}) });
    try {
      const result = await runRunner({
        api: createApiClient({ baseUrl: api.baseUrl, token: TOKEN, retryBaseMs: 5 }),
        scanSite: scanWithShots,
        limits: DEFAULT_LIMITS,
        ledger: emptyLedger(),
        persistLedger: async () => undefined,
      });
      expect(result.jobs.map((j) => j.outcome)).toEqual(['completed']);
      const body = api.results()[0]?.body as { report: { shots: { home: { desktop: string | null; mobile: string | null } }; findings: { ruleId: string; shotKey: string | null }[] } };
      expect(body.report.shots.home).toEqual({ desktop, mobile: null });
      expect(body.report.findings.find((f) => f.ruleId === 'image-alt')?.shotKey).toBe(crop);
      if (assetStatus) expect(api.events().filter((e) => e.startsWith('asset:') || e.startsWith('result:'))).toEqual(['asset:home-desktop.jpg', 'asset:f-image-alt.jpg', 'result:completed']);
    } finally {
      await api.close();
    }
  });
});
