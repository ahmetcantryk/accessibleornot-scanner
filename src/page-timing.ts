import type { Throttle } from './politeness.js';
import type { PageScan, PageTiming } from './types.js';

/**
 * Sayfa×görünüm süre kırılımı (backlog #69): sayfa limiti ve Actions dakikası ölçülmüş süreye dayansın.
 *   waitMs   : hız sınırı beklemesi (1 istek/sn ya da robots Crawl-delay)
 *   navMs    : goto + yerleşme (load/networkidle) + bot doğrulaması; bekleme hariç
 *   consentMs: başlık okuma + çerez bannerı kapatma
 *   axeMs    : axe enjeksiyon + denetim
 *   ibmMs    : IBM enjeksiyon + denetim + axe düğümlerinin XPath çözümlemesi (birleştirme için)
 *   shotsMs  : ana sayfa görüntüsü + bulgu kırpmaları (sayfa taramasından sonra)
 *   totalMs  : hepsi (PageScan.durationMs + shotsMs)
 */

export const ZERO_TIMING: PageTiming = { waitMs: 0, navMs: 0, consentMs: 0, axeMs: 0, ibmMs: 0, shotsMs: 0, totalMs: 0 };

const ms = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);

/** Eksik aşama 0; negatif ya da sonlu olmayan değer 0'a çekilir. */
export function pageTiming(parts: Partial<PageTiming>): PageTiming {
  return {
    waitMs: ms(parts.waitMs ?? 0),
    navMs: ms(parts.navMs ?? 0),
    consentMs: ms(parts.consentMs ?? 0),
    axeMs: ms(parts.axeMs ?? 0),
    ibmMs: ms(parts.ibmMs ?? 0),
    shotsMs: ms(parts.shotsMs ?? 0),
    totalMs: ms(parts.totalMs ?? 0),
  };
}

/** scanOne'ın zaman damgaları: yükleme bitişi ve tarama bitişi mutlak (Date.now), diğerleri süre. */
export interface ScanMarks {
  readonly startedAt: number;
  /** loadPage dönüşü (hız sınırı beklemesi + yükleme). */
  readonly loadedAt: number;
  readonly finishedAt: number;
  /** loadPage içindeki hız sınırı beklemesi (timedThrottle). */
  readonly waitMs: number;
  readonly consentMs?: number;
  readonly axeMs?: number;
  readonly ibmMs?: number;
}

/**
 * Sayfa taramasının süresi ve kırılımı (görüntü öncesi): durationMs = bitiş − başlangıç (beklemeyle),
 * navMs = yükleme bitişi − başlangıç − bekleme, totalMs = durationMs (shotsMs sonra withShotsTiming ile eklenir).
 */
export function scanTiming(marks: ScanMarks): Pick<PageScan, 'durationMs' | 'timing'> {
  const durationMs = ms(marks.finishedAt - marks.startedAt);
  const timing = pageTiming({
    waitMs: marks.waitMs,
    navMs: marks.loadedAt - marks.startedAt - marks.waitMs,
    consentMs: marks.consentMs,
    axeMs: marks.axeMs,
    ibmMs: marks.ibmMs,
    totalMs: durationMs,
  });
  return { durationMs, timing };
}

/** Görüntü süresini taramaya ekler (yeni nesne): shotsMs ve totalMs güncellenir, durationMs aynı kalır. */
export function withShotsTiming(scan: PageScan, shotsMs: number): PageScan {
  const base = scan.timing ?? pageTiming({ totalMs: scan.durationMs });
  const shots = ms(shotsMs);
  return { ...scan, timing: { ...base, shotsMs: base.shotsMs + shots, totalMs: base.totalMs + shots } };
}

/** Hız sınırı beklemesini ölçen sarmalayıcı: her wait() süresi onWait'e bildirilir. */
export function timedThrottle(throttle: Throttle, onWait: (waitedMs: number) => void, now: () => number = Date.now): Throttle {
  return {
    ...throttle,
    wait: async () => {
      const started = now();
      await throttle.wait();
      onWait(now() - started);
    },
  };
}

/** Sıralı dizide yüzdelik (en yakın sıra yöntemi); boş dizide 0. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)] ?? 0;
}

export const TIMING_PHASES = ['waitMs', 'navMs', 'consentMs', 'axeMs', 'ibmMs', 'shotsMs', 'totalMs'] as const;
export type TimingPhase = (typeof TIMING_PHASES)[number];

export interface PhaseStats {
  readonly median: number;
  readonly p90: number;
  readonly sum: number;
}

export interface TimingSummary {
  /** Süresi ölçülmüş taranan sayfa×görünüm sayısı. */
  readonly pages: number;
  readonly phases: Readonly<Record<TimingPhase, PhaseStats>>;
}

/** Yalnız taranan (status: scanned) ve süre kaydı olan sayfalar. */
export function summarizeTimings(scans: readonly PageScan[]): TimingSummary {
  const timings = scans.flatMap((s) => (s.status === 'scanned' && s.timing ? [s.timing] : []));
  const statsOf = (phase: TimingPhase): PhaseStats => {
    const values = timings.map((t) => t[phase]);
    return { median: percentile(values, 50), p90: percentile(values, 90), sum: values.reduce((a, b) => a + b, 0) };
  };
  const phases = Object.fromEntries(TIMING_PHASES.map((p) => [p, statsOf(p)])) as Record<TimingPhase, PhaseStats>;
  return { pages: timings.length, phases };
}

const sec = (value: number): string => (value / 1000).toFixed(1);

/** Tarama sonu günlük satırı; ölçülmüş sayfa yoksa null. */
export function timingSummaryLine(summary: TimingSummary): string | null {
  if (summary.pages === 0) return null;
  const p = summary.phases;
  const part = (label: string, phase: TimingPhase): string => `${label} ${sec(p[phase].median)}/${sec(p[phase].p90)}`;
  return `Sayfa süresi (${summary.pages} sayfa×görünüm, medyan/p90 sn): ${[part('toplam', 'totalMs'), part('yükleme', 'navMs'), part('axe', 'axeMs'), part('IBM', 'ibmMs'), part('görüntü', 'shotsMs'), part('bekleme', 'waitMs'), part('banner', 'consentMs')].join(' · ')}`;
}

/** Sayfa günlük satırı eki: " [4.2 sn: yükleme 2.1 · axe 0.8 · IBM 0.6 · görüntü 0.3]"; süre kaydı yoksa boş. */
export function pageTimingNote(timing: PageTiming | undefined): string {
  if (!timing) return '';
  const shots = timing.shotsMs > 0 ? ` · görüntü ${sec(timing.shotsMs)}` : '';
  return ` [${sec(timing.totalMs)} sn: yükleme ${sec(timing.navMs)} · axe ${sec(timing.axeMs)} · IBM ${sec(timing.ibmMs)}${shots}]`;
}
