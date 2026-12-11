import type { SiteType } from './classify.js';
import { kindOf, PAGE_KINDS, type PageKind } from './page-kind.js';
import type { DiscoveryResult, PageCandidate, PageScan } from './types.js';

/**
 * Kapsam raporu: "sitenin ne kadarını gördük, ne kadarını taradık, gerisini neden taramadık".
 * Keşif taslağı (DiscoveryCoverage) discover() içinde, plan kırpması plan.ts'te, son hali tarama sonrası (buildCoverage) üretilir.
 */

export interface SitemapCoverage {
  readonly declaredInRobots: number;
  readonly read: readonly string[];
  readonly requests: number;
  readonly durationMs: number;
  readonly budgetHit: boolean;
}

/** discover() çıktısındaki kapsam taslağı. */
export interface DiscoveryCoverage {
  readonly siteType: SiteType;
  /** Tekil, aynı site, robots izinli sayfa URL'si (link + sitemap + atlama + yoklama). */
  readonly discovered: number;
  /** Sitemaplerden gelen (filtre sonrası) URL. */
  readonly sitemapUrls: number;
  /** Yalnız sitemapte bulunan (hiçbir sayfa linkinde görülmeyen) URL: sitemapin keşfe kattığı. */
  readonly sitemapOnlyUrls: number;
  /** Sayfa linklerinden (ana sayfa + atlamalar) gelen URL. */
  readonly linkUrls: number;
  /** Şablon başına temsilî seçim sonrası aday (plan kırpmasından önce). */
  readonly candidates: number;
  readonly byKind: Readonly<Record<PageKind, number>>;
  readonly skippedReason: Readonly<Record<string, number>>;
  readonly sitemap: SitemapCoverage;
}

/** discover() dönüşü: rapor sözleşmesindeki DiscoveryResult + kapsam taslağı (alan eklemek types.ts'e dokunmadan). */
export interface DiscoveryWithCoverage extends DiscoveryResult {
  readonly coverage: DiscoveryCoverage;
}

export interface KindCoverage {
  readonly discovered: number;
  readonly selected: number;
  readonly scanned: number;
}

/** report.coverage */
export interface Coverage {
  readonly siteType: SiteType | null;
  readonly discovered: number;
  readonly sitemapUrls: number;
  /** Taranmış tekil URL (en az bir görünümde status=scanned). */
  readonly scanned: number;
  /** Tarama için seçilen tekil URL. */
  readonly selected: number;
  /** Yalnız sıfır olmayan türler. */
  readonly byTemplate: Readonly<Partial<Record<PageKind, KindCoverage>>>;
  /** Keşfedilip taranmayan URL'lerin nedenleri (sıfırlar atılır). */
  readonly skippedReason: Readonly<Record<string, number>>;
}

export function hasCoverage(d: DiscoveryResult): d is DiscoveryWithCoverage {
  const c: unknown = (d as Partial<DiscoveryWithCoverage>).coverage;
  return typeof c === 'object' && c !== null && 'discovered' in c && 'byKind' in c;
}

const nonZero = (r: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(r).filter(([, v]) => v > 0));

/** Seçilmiş ama taranamamış URL'nin nedeni: en iyi görünüm durumu (scanned > blocked > error > skipped), kaydı yoksa süre. */
function notScannedReasons(selected: readonly PageCandidate[], scans: readonly PageScan[]): Record<string, number> {
  const statuses = new Map<string, Set<PageScan['status']>>();
  for (const s of scans) statuses.set(s.url, new Set([...(statuses.get(s.url) ?? []), s.status]));
  const reasons: Record<string, number> = { blocked: 0, error: 0, circuitBreaker: 0, timeLimit: 0 };
  for (const c of selected) {
    const seen = statuses.get(c.url);
    if (seen?.has('scanned')) continue;
    const key = !seen ? 'timeLimit' : seen.has('blocked') ? 'blocked' : seen.has('error') ? 'error' : 'circuitBreaker';
    reasons[key] = (reasons[key] ?? 0) + 1;
  }
  return reasons;
}

/**
 * Tarama sonrası kapsam. `discovery.selected` plan sonrası listedir (scan-site plan adaylarını yazar).
 * Keşif taslağı yoksa (eski çağrı, test) yalnız seçilen/taranan sayılarıyla döner.
 */
export function buildCoverage(discovery: DiscoveryResult, scans: readonly PageScan[]): Coverage {
  const draft = hasCoverage(discovery) ? discovery.coverage : null;
  const selected = [...new Map(discovery.selected.map((c) => [c.url, c])).values()];
  const scannedUrls = new Set(scans.filter((s) => s.status === 'scanned').map((s) => s.url));
  const byTemplate: Partial<Record<PageKind, KindCoverage>> = {};
  for (const kind of PAGE_KINDS) {
    const own = selected.filter((c) => kindOf(c) === kind);
    const entry: KindCoverage = {
      discovered: draft?.byKind[kind] ?? own.length,
      selected: own.length,
      scanned: own.filter((c) => scannedUrls.has(c.url)).length,
    };
    if (entry.discovered + entry.selected + entry.scanned > 0) byTemplate[kind] = entry;
  }
  const candidates = draft?.candidates ?? selected.length;
  return {
    siteType: draft?.siteType ?? null,
    discovered: draft?.discovered ?? selected.length,
    sitemapUrls: draft?.sitemapUrls ?? 0,
    scanned: selected.filter((c) => scannedUrls.has(c.url)).length,
    selected: selected.length,
    byTemplate,
    skippedReason: nonZero({
      ...(draft?.skippedReason ?? {}),
      pageLimit: Math.max(0, candidates - selected.length),
      ...notScannedReasons(selected, scans),
    }),
  };
}
