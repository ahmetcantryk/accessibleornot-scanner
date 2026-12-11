import { isScored } from './priority.js';
import type { RunnerEvent } from './progress.js';
import type { PageScan, PageStatus, PageTiming } from './types.js';

/**
 * Canlı günlük sayfa olayı: her sayfa×görünüm için ayrı (API progress-derive artık pageScanned türetmez).
 *   - Taranan sayfa: pageScanned {url, findings, ms, pagesDone, pagesTotal, viewport, navMs, axeMs, ibmMs, shotsMs}; url ve findings her zaman dolu.
 *     viewport: "desktop" | "mobile" (aynı URL iki görünümde iki olay; web ileride ayırır).
 *     ms: sayfanın toplam süresi (görüntü dahil, PageTiming.totalMs). navMs/axeMs/ibmMs/shotsMs süre kırılımıdır (#69);
 *     süre kaydı olmayan taramada gönderilmez ve ms = durationMs (geriye uyumlu: API ve web ek alanları yok sayar).
 *   - Taranamayan: pageSkipped {url, reason} (web scan-log PageSkipReason).
 * findings kural biriminde, yalnız skora giren WCAG (API scoredRuleCount, rapor summary.totalFindings ile aynı birim).
 * url yalnız path (sorgu/parça atılır; host taşımaz, yönlenen sitelerde de API kabul eder).
 */

/** API olay params sınırı 300 bayt (MAX_EVENT_PARAMS_BYTES): kalan alanlarla birlikte sığsın (test: en kötü durum). */
export const PAGE_PATH_MAX = 120;

type SkipReason = 'blocked' | 'error';
const SKIP_REASON: Readonly<Record<Exclude<PageStatus, 'scanned'>, SkipReason>> = {
  blocked: 'blocked',
  // Devre kesici: art arda engel sonrası atlanan sayfa.
  skipped: 'blocked',
  error: 'error',
};

export function pagePath(url: string): string {
  if (!URL.canParse(url)) return '/';
  return new URL(url).pathname.slice(0, PAGE_PATH_MAX) || '/';
}

const scoredRules = (scan: PageScan): number => new Set(scan.violations.filter(isScored).map((v) => v.ruleId)).size;

const whole = (ms: number): number => Math.max(0, Math.round(ms));

/** Süre kırılımı olay alanları; kayıt yoksa boş. */
const timingParams = (timing: PageTiming | undefined): Record<string, number> =>
  timing ? { navMs: whole(timing.navMs), axeMs: whole(timing.axeMs), ibmMs: whole(timing.ibmMs), shotsMs: whole(timing.shotsMs) } : {};

export function pageEvent(scan: PageScan, pagesDone: number, pagesTotal: number): RunnerEvent {
  const url = pagePath(scan.url);
  if (scan.status !== 'scanned') return { key: 'pageSkipped', params: { url, reason: SKIP_REASON[scan.status] } };
  const ms = whole(scan.timing?.totalMs ?? scan.durationMs);
  return { key: 'pageScanned', params: { url, findings: scoredRules(scan), ms, pagesDone, pagesTotal, viewport: scan.viewport, ...timingParams(scan.timing) } };
}
