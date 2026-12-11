import { describe, expect, it } from 'vitest';
import {
  pageTiming,
  pageTimingNote,
  percentile,
  scanTiming,
  summarizeTimings,
  timedThrottle,
  timingSummaryLine,
  withShotsTiming,
  ZERO_TIMING,
} from '../src/page-timing.js';
import type { Throttle } from '../src/politeness.js';
import type { PageScan } from '../src/types.js';
import { pageScan } from './fixtures.js';

// #69: sayfa başına süre kırılımı (yükleme, axe, IBM, görüntü, toplam) raporda ve canlı olayda ölçülebilir olmalı.

const timed = (totalMs: number, extra: Partial<PageScan> = {}): PageScan => ({
  ...pageScan('https://magaza.com/p', 'product', []),
  durationMs: totalMs,
  timing: pageTiming({ navMs: totalMs / 2, axeMs: totalMs / 4, ibmMs: totalMs / 4, totalMs }),
  ...extra,
});

describe('pageTiming', () => {
  it('eksik aşama 0; negatif, kesirli ve sonlu olmayan değerler temizlenir', () => {
    expect(pageTiming({})).toEqual(ZERO_TIMING);
    expect(pageTiming({ navMs: -5, axeMs: 12.6, ibmMs: Number.NaN, totalMs: Number.POSITIVE_INFINITY })).toEqual({ ...ZERO_TIMING, axeMs: 13 });
  });
});

describe('scanTiming (scanOne süre birleştirmesi)', () => {
  it('nav = yükleme bitişi − başlangıç − bekleme; total = duration = bitiş − başlangıç; fazlar olduğu gibi', () => {
    const out = scanTiming({ startedAt: 10_000, loadedAt: 12_300, finishedAt: 15_000, waitMs: 400, consentMs: 120, axeMs: 1_500, ibmMs: 700 });
    expect(out).toEqual({
      durationMs: 5_000,
      timing: { waitMs: 400, navMs: 1_900, consentMs: 120, axeMs: 1_500, ibmMs: 700, shotsMs: 0, totalMs: 5_000 },
    });
  });

  it('görüntü yokken totalMs === durationMs; yükleme hatasında motor fazları 0', () => {
    const out = scanTiming({ startedAt: 0, loadedAt: 30_000, finishedAt: 30_050, waitMs: 0, consentMs: 50 });
    expect(out.timing?.totalMs).toBe(out.durationMs);
    expect(out.timing).toMatchObject({ navMs: 30_000, consentMs: 50, axeMs: 0, ibmMs: 0, shotsMs: 0 });
  });

  it('saat geri giderse ya da bekleme yüklemeden uzun ölçülürse negatif süre çıkmaz', () => {
    const out = scanTiming({ startedAt: 5_000, loadedAt: 5_100, finishedAt: 4_000, waitMs: 300 });
    expect(out.durationMs).toBe(0);
    expect(out.timing).toMatchObject({ navMs: 0, totalMs: 0 });
  });

  it('withShotsTiming ile birlikte: total = duration + shots, duration değişmez', () => {
    const scan = { ...pageScan('https://magaza.com/', 'other', []), ...scanTiming({ startedAt: 0, loadedAt: 800, finishedAt: 2_000, waitMs: 0, axeMs: 700, ibmMs: 300 }) };
    const out = withShotsTiming(scan, 250);
    expect(out.durationMs).toBe(2_000);
    expect(out.timing).toMatchObject({ shotsMs: 250, totalMs: 2_250, navMs: 800 });
  });
});

describe('withShotsTiming', () => {
  it('görüntü süresini shotsMs ve totalMs\'e ekler; durationMs ve özgün tarama değişmez', () => {
    const scan = timed(1_000);
    const out = withShotsTiming(scan, 250);
    expect(out.timing).toMatchObject({ shotsMs: 250, totalMs: 1_250, navMs: 500 });
    expect(out.durationMs).toBe(1_000);
    expect(scan.timing?.totalMs).toBe(1_000);
    expect(out).not.toBe(scan);
  });

  it('süre kaydı olmayan taramada durationMs taban alınır', () => {
    const scan = { ...pageScan('https://magaza.com/', 'other', []), durationMs: 800 };
    expect(withShotsTiming(scan, 200).timing).toEqual({ ...ZERO_TIMING, shotsMs: 200, totalMs: 1_000 });
  });
});

describe('timedThrottle', () => {
  it('her wait() süresini bildirir; count ve raiseInterval asıl sıradan gelir', async () => {
    const clock = { t: 0 };
    const raised: number[] = [];
    const inner: Throttle = {
      wait: async () => {
        clock.t += 700;
      },
      count: () => 3,
      raiseInterval: (ms) => raised.push(ms),
    };
    const waits: number[] = [];
    const throttle = timedThrottle(inner, (ms) => waits.push(ms), () => clock.t);
    await throttle.wait();
    await throttle.wait();
    throttle.raiseInterval(2_000);
    expect(waits).toEqual([700, 700]);
    expect(throttle.count()).toBe(3);
    expect(raised).toEqual([2_000]);
  });
});

describe('percentile', () => {
  it('en yakın sıra: 1..10 için p50 = 5, p90 = 9, p100 = 10; boş dizi 0; girdi dizisi yerinde sıralanmaz', () => {
    const values = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
    expect(percentile(values, 50)).toBe(5);
    expect(percentile(values, 90)).toBe(9);
    expect(percentile(values, 100)).toBe(10);
    expect(percentile([], 50)).toBe(0);
    expect(percentile([42], 90)).toBe(42);
    expect(values[0]).toBe(10);
  });
});

describe('summarizeTimings', () => {
  it('yalnız taranan ve süre kaydı olan sayfalar; medyan, p90, toplam', () => {
    const scans = [timed(1_000), timed(2_000), timed(3_000), timed(9_000, { status: 'error' }), { ...pageScan('https://magaza.com/x', 'other', []), durationMs: 7_000 }];
    const s = summarizeTimings(scans);
    expect(s.pages).toBe(3);
    expect(s.phases.totalMs).toEqual({ median: 2_000, p90: 3_000, sum: 6_000 });
    expect(s.phases.navMs.median).toBe(1_000);
    expect(s.phases.shotsMs.sum).toBe(0);
  });

  it('günlük satırı: ölçülmüş sayfa yoksa null, varsa medyan/p90 saniye', () => {
    expect(timingSummaryLine(summarizeTimings([]))).toBeNull();
    const line = timingSummaryLine(summarizeTimings([timed(1_000), timed(3_000)]));
    expect(line).toContain('2 sayfa×görünüm');
    expect(line).toContain('toplam 1.0/3.0');
    expect(line).toContain('yükleme 0.5/1.5');
  });
});

describe('pageTimingNote', () => {
  it('süre kaydı yoksa boş; görüntü 0 ise yazılmaz', () => {
    expect(pageTimingNote(undefined)).toBe('');
    expect(pageTimingNote(pageTiming({ navMs: 2_100, axeMs: 800, ibmMs: 600, totalMs: 3_500 }))).toBe(' [3.5 sn: yükleme 2.1 · axe 0.8 · IBM 0.6]');
    expect(pageTimingNote(pageTiming({ shotsMs: 300, totalMs: 300 }))).toContain('görüntü 0.3');
  });
});
