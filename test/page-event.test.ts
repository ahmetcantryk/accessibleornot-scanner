import { describe, expect, it } from 'vitest';
import { pageEvent, pagePath, PAGE_PATH_MAX } from '../src/page-event.js';
import { runScanLoop, type ViewportSession } from '../src/scan-loop.js';
import { createBudget } from '../src/budget.js';
import { pageTiming } from '../src/page-timing.js';
import type { PageScan, RuleViolation } from '../src/types.js';
import { pageScan, violation } from './fixtures.js';

// Canlı günlük: her sayfa×görünüm için ayrı olay; url ve findings her zaman dolu (API progress-derive artık türetmez).
// findings kural biriminde ve yalnız skora girenler (API scoredRuleCount / rapor summary.totalFindings ile aynı birim).

const ibmOnly = (ruleId: string): RuleViolation => ({ ...violation(ruleId, 'serious'), engines: ['ibm'], scoreEligible: false });

describe('pageEvent', () => {
  it('taranan sayfa: pageScanned {url (path, sorgusuz), findings (skora giren kural), ms, pagesDone, pagesTotal, viewport}', () => {
    const scan: PageScan = {
      ...pageScan('https://magaza.com/urun/1?utm=x#a', 'product', [
        violation('color-contrast', 'serious'),
        violation('image-alt', 'critical'),
        violation('region', 'moderate', []), // best-practice: sayılmaz
        ibmOnly('ibm-input-label'), // IBM'e özgü: skor dışı
      ]),
      durationMs: 2_345,
    };
    expect(pageEvent(scan, 3, 8)).toEqual({ key: 'pageScanned', params: { url: '/urun/1', findings: 2, ms: 2_345, pagesDone: 3, pagesTotal: 8, viewport: 'desktop' } });
    expect(pageEvent({ ...scan, viewport: 'mobile' }, 4, 8).params).toMatchObject({ viewport: 'mobile' });
  });

  it('süre kırılımı varsa: ms = toplam (görüntü dahil), navMs/axeMs/ibmMs/shotsMs ayrı alanlar (#69)', () => {
    const scan: PageScan = {
      ...pageScan('https://magaza.com/urun/1', 'product', []),
      durationMs: 3_000,
      timing: pageTiming({ waitMs: 100, navMs: 1_800.4, consentMs: 50, axeMs: 600, ibmMs: 450, shotsMs: 700, totalMs: 3_700 }),
    };
    expect(pageEvent(scan, 1, 4).params).toEqual({ url: '/urun/1', findings: 0, ms: 3_700, pagesDone: 1, pagesTotal: 4, viewport: 'desktop', navMs: 1_800, axeMs: 600, ibmMs: 450, shotsMs: 700 });
  });

  it('en kötü durumda params API sınırına (api MAX_EVENT_PARAMS_BYTES = 300 B) sığar', () => {
    // Gerçekçi üst sınırların üstü: her süre 9.999.999 ms (~2,8 sa), 999 skora giren kural, 9999/9999 sayfa,
    // 120 karakter yol (PAGE_PATH_MAX), en uzun görünüm adı "desktop".
    const big = 9_999_999;
    const scan: PageScan = {
      ...pageScan(`https://magaza.com/${'a'.repeat(400)}`, 'product', Array.from({ length: 999 }, (_, i) => violation(`rule-${i}`, 'serious'))),
      viewport: 'desktop',
      durationMs: big,
      timing: pageTiming({ waitMs: big, navMs: big, consentMs: big, axeMs: big, ibmMs: big, shotsMs: big, totalMs: big }),
    };
    const params = pageEvent(scan, 9_999, 9_999).params;
    expect(params).toMatchObject({ findings: 999, ms: big, navMs: big, axeMs: big, ibmMs: big, shotsMs: big, pagesDone: 9_999, pagesTotal: 9_999, viewport: 'desktop' });
    expect(String(params.url)).toHaveLength(PAGE_PATH_MAX);
    const bytes = new TextEncoder().encode(JSON.stringify(params)).length;
    expect(bytes).toBeLessThanOrEqual(300);
  });

  it('ihlalsiz sayfada findings 0 (eksik değil)', () => {
    expect(pageEvent(pageScan('https://magaza.com/', 'other', []), 1, 2).params).toMatchObject({ url: '/', findings: 0 });
  });

  it('taranamayan sayfa pageSkipped {url, reason}: blocked/skipped -> blocked, error -> error', () => {
    const base = pageScan('https://magaza.com/sepet', 'cart', []);
    expect(pageEvent({ ...base, status: 'blocked' }, 1, 2)).toEqual({ key: 'pageSkipped', params: { url: '/sepet', reason: 'blocked' } });
    expect(pageEvent({ ...base, status: 'skipped' }, 1, 2).params).toEqual({ url: '/sepet', reason: 'blocked' });
    expect(pageEvent({ ...base, status: 'error' }, 1, 2).params).toEqual({ url: '/sepet', reason: 'error' });
  });

  it('pagePath: uzun yol kırpılır (API params bayt sınırı), bozuk adres "/"', () => {
    expect(pagePath(`https://magaza.com/${'a'.repeat(400)}`)).toHaveLength(PAGE_PATH_MAX);
    expect(pagePath('bozuk')).toBe('/');
  });
});

describe('runScanLoop onPage', () => {
  it('her sayfa×görünüm için ayrı çağrı, sayfanın taraması ile', async () => {
    const calls: [number, number, string, string][] = [];
    const openViewport = async (viewport: PageScan['viewport']): Promise<ViewportSession> => ({
      scan: async (c) => pageScan(c.url, c.template, [], [], viewport),
      close: async () => undefined,
    });
    const candidates = [{ url: 'https://magaza.com/', template: 'other' as const, source: 'home' as const }, { url: 'https://magaza.com/p/1', template: 'product' as const, source: 'link' as const }];
    await runScanLoop(candidates, ['desktop', 'mobile'], {
      openViewport,
      budget: createBudget(600_000),
      onPage: (done, total, url, scan) => calls.push([done, total, url, scan.viewport]),
    });
    expect(calls).toEqual([
      [1, 4, 'https://magaza.com/', 'desktop'],
      [2, 4, 'https://magaza.com/p/1', 'desktop'],
      [3, 4, 'https://magaza.com/', 'mobile'],
      [4, 4, 'https://magaza.com/p/1', 'mobile'],
    ]);
  });
});
