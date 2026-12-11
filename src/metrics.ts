import { z } from 'zod';
import type { Budget } from './budget.js';
import { errorMessage } from './log.js';
import { PLAN_TEMPLATE_ORDER } from './plan.js';
import type { PageCandidate, PageScan, Template } from './types.js';

/**
 * PageSpeed benzeri sayfa metrikleri (Lighthouse: performance, accessibility, best-practices, seo; mobil, simulate).
 * Bu modül tarayıcıdan bağımsızdır: hedef seçimi, LHR'den alan çıkarma, medyan özet ve süre bütçeli ölçüm döngüsü.
 * Gerçek Lighthouse çağrısı `lighthouse.ts` içindedir (enjekte edilir) ki birim testleri mock'la koşsun.
 */

export const METRIC_CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'] as const;
export const METRICS_FORM_FACTOR = 'mobile' as const;
export const METRICS_THROTTLING = 'simulate' as const;
/** Tam modda ölçülen en fazla sayfa (ana sayfa + şablon başına 1). */
export const FULL_METRICS_MAX_PAGES = 5;
/** Bir ölçüme başlamak için gereken en az kalan metrik bütçesi (sayfa başına ~15 sn). */
export const METRICS_PAGE_BUDGET_MS = 15_000;
/** Tek ölçümün sert sınırı; kalan bütçe daha azsa o kadar. */
export const METRICS_PAGE_MAX_MS = 45_000;
const PAGE_MAX_MS_LIMITS = { min: 15_000, max: 300_000 } as const;

/**
 * Tek ölçümün sınırı: SCAN_METRICS_PAGE_MAX_MS (15-300 sn) ya da varsayılan 45 sn. Araştırma taramaları ağır sayfalarda
 * Lighthouse'u kesmemek için yükseltir. Geçersiz değer açık hata verir (sessizce varsayılana dönmez).
 */
export function metricsPageMaxMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env.SCAN_METRICS_PAGE_MAX_MS?.trim();
  if (!raw) return METRICS_PAGE_MAX_MS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < PAGE_MAX_MS_LIMITS.min || n > PAGE_MAX_MS_LIMITS.max) {
    throw new Error(`SCAN_METRICS_PAGE_MAX_MS geçersiz ("${raw}"): ${PAGE_MAX_MS_LIMITS.min}-${PAGE_MAX_MS_LIMITS.max} ms arası tam sayı olmalı`);
  }
  return n;
}

export interface PageMetrics {
  readonly url: string;
  readonly templateKind: Template;
  /** Ana sayfa mı (şablonu genelde "other"). */
  readonly isHome: boolean;
  /** Kategori puanları 0-100 (Lighthouse 0-1 × 100, yuvarlanmış); hesaplanamadıysa null. */
  readonly performance: number | null;
  readonly accessibility: number | null;
  readonly bestPractices: number | null;
  readonly seo: number | null;
  readonly lcpMs: number | null;
  readonly clsScore: number | null;
  readonly tbtMs: number | null;
  readonly fcpMs: number | null;
  /** Ana belge sunucu yanıt süresi (Lighthouse "server-response-time"). */
  readonly ttfbMs: number | null;
  readonly transferBytes: number | null;
  readonly requests: number | null;
  /**
   * Lighthouse erişilebilirlik kategorisinde başarısız (score 0) denetimler: ağırlıklı olanlar `weighted`, ağırlığı 0 olanlar
   * (puanı etkilemeyen) `unweighted`. Elle denetimler ve uygulanamayanlar dahil değil. Eski raporlarda alan yok.
   */
  readonly accessibilityFailedAudits?: { readonly weighted: readonly string[]; readonly unweighted: readonly string[] };
}

export interface MetricsSummary {
  /** Ölçülen sayfaların medyanı; ölçüm yoksa null. */
  readonly performance: number | null;
  readonly seo: number | null;
  readonly bestPractices: number | null;
}

/**
 * complete: planlanan tüm sayfalar ölçüldü. partial: süre bütçesi ya da sayfa hatası nedeniyle bir kısmı.
 * skipped: hiçbiri ölçülemedi (süre yetmedi / hata). disabled: ölçüm kapalı ya da ana sayfa taranamadı.
 */
export type MetricsStatus = 'complete' | 'partial' | 'skipped' | 'disabled';

export interface ReportMetrics {
  readonly status: MetricsStatus;
  readonly engine: string;
  readonly formFactor: typeof METRICS_FORM_FACTOR;
  readonly throttling: typeof METRICS_THROTTLING;
  readonly planned: number;
  readonly measured: number;
  /** Süre bütçesi yetmediği için hiç başlanmayan sayfa sayısı. */
  readonly skippedForTime: number;
  readonly pages: readonly PageMetrics[];
  readonly summary: MetricsSummary;
  /** Ölçülemeyen sayfalar ve nedenleri (kısa). */
  readonly notes: readonly string[];
}

export interface MetricTarget {
  readonly url: string;
  readonly template: Template;
  readonly isHome: boolean;
}

/** Lighthouse sonucunun (LHR) kullandığımız kısmı; gerçek LHR yapısal olarak buna uyar. */
export interface LhrLike {
  readonly categories: Readonly<Record<string, { readonly score: number | null; readonly auditRefs?: readonly { readonly id: string; readonly weight: number }[] } | undefined>>;
  readonly audits: Readonly<Record<string, { readonly score?: number | null; readonly scoreDisplayMode?: string; readonly numericValue?: number; readonly details?: unknown } | undefined>>;
  readonly runtimeError?: { readonly code: string; readonly message?: string };
}

export const EMPTY_SUMMARY: MetricsSummary = { performance: null, seo: null, bestPractices: null };

export function disabledMetrics(engine: string, note: string | null = null): ReportMetrics {
  return {
    status: 'disabled',
    engine,
    formFactor: METRICS_FORM_FACTOR,
    throttling: METRICS_THROTTLING,
    planned: 0,
    measured: 0,
    skippedForTime: 0,
    pages: [],
    summary: EMPTY_SUMMARY,
    notes: note ? [note] : [],
  };
}

/**
 * Ölçülecek sayfalar: axe ile başarıyla taranmış adaylardan ana sayfa önce, sonra plan sırasıyla şablon başına 1.
 * Ana sayfanın şablonu (genelde "other") temsil edilmiş sayılır.
 */
export function selectMetricTargets(candidates: readonly PageCandidate[], scans: readonly PageScan[], maxPages: number): MetricTarget[] {
  if (maxPages <= 0) return [];
  const scanned = new Set(scans.filter((s) => s.status === 'scanned').map((s) => s.url));
  const ok = candidates.filter((c) => scanned.has(c.url));
  const home = ok.find((c) => c.source === 'home');
  const covered = new Set<Template>(home ? [home.template] : []);
  const perTemplate = PLAN_TEMPLATE_ORDER.filter((t) => !covered.has(t))
    .map((t) => ok.find((c) => c.template === t && c !== home))
    .filter((c): c is PageCandidate => c !== undefined);
  const ordered = [...(home ? [home] : []), ...perTemplate];
  return ordered.slice(0, maxPages).map((c) => ({ url: c.url, template: c.template, isHome: c === home }));
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const roundTo = (v: number | null, digits = 0): number | null => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

function categoryScore(lhr: LhrLike, id: string): number | null {
  const score = finite(lhr.categories[id]?.score);
  return score === null ? null : Math.round(Math.min(1, score) * 100);
}

const auditValue = (lhr: LhrLike, id: string, digits = 0): number | null => roundTo(finite(lhr.audits[id]?.numericValue), digits);

const DiagnosticsSchema = z.object({ items: z.array(z.object({ numRequests: z.number().int().min(0) })).min(1) });
const ItemsSchema = z.object({ items: z.array(z.unknown()) });

function requestCount(lhr: LhrLike): number | null {
  const diag = DiagnosticsSchema.safeParse(lhr.audits['diagnostics']?.details);
  if (diag.success) return diag.data.items[0]?.numRequests ?? null;
  const net = ItemsSchema.safeParse(lhr.audits['network-requests']?.details);
  return net.success ? net.data.items.length : null;
}

/** Erişilebilirlik kategorisinde başarısız denetimler; kategori yoksa undefined. */
export function failedAccessibilityAudits(lhr: LhrLike): PageMetrics['accessibilityFailedAudits'] {
  const refs = lhr.categories['accessibility']?.auditRefs;
  if (!refs) return undefined;
  const failed = refs.filter((r) => {
    const audit = lhr.audits[r.id];
    return audit?.score === 0 && audit.scoreDisplayMode !== 'manual' && audit.scoreDisplayMode !== 'notApplicable';
  });
  return { weighted: failed.filter((r) => r.weight > 0).map((r) => r.id), unweighted: failed.filter((r) => r.weight <= 0).map((r) => r.id) };
}

export function extractPageMetrics(lhr: LhrLike, target: MetricTarget): PageMetrics {
  return {
    url: target.url,
    templateKind: target.template,
    isHome: target.isHome,
    performance: categoryScore(lhr, 'performance'),
    accessibility: categoryScore(lhr, 'accessibility'),
    bestPractices: categoryScore(lhr, 'best-practices'),
    seo: categoryScore(lhr, 'seo'),
    lcpMs: auditValue(lhr, 'largest-contentful-paint'),
    clsScore: auditValue(lhr, 'cumulative-layout-shift', 3),
    tbtMs: auditValue(lhr, 'total-blocking-time'),
    fcpMs: auditValue(lhr, 'first-contentful-paint'),
    ttfbMs: auditValue(lhr, 'server-response-time'),
    transferBytes: auditValue(lhr, 'total-byte-weight'),
    requests: requestCount(lhr),
    accessibilityFailedAudits: failedAccessibilityAudits(lhr),
  };
}

/** Null olmayan değerlerin medyanı (çift sayıda ortadaki ikisinin ortalaması), tam sayıya yuvarlanır. */
export function median(values: readonly (number | null)[]): number | null {
  const sorted = values.filter((v): v is number => v !== null).toSorted((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[mid] : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return value === undefined ? null : Math.round(value);
}

export function summarizeMetrics(pages: readonly PageMetrics[]): MetricsSummary {
  return {
    performance: median(pages.map((p) => p.performance)),
    seo: median(pages.map((p) => p.seo)),
    bestPractices: median(pages.map((p) => p.bestPractices)),
  };
}

/** Ölçüm hatası; `outOfTime` ise site bütçesi ölçüm sürerken bitti (döngü durur). */
export class MetricsRunError extends Error {
  constructor(
    message: string,
    readonly outOfTime: boolean,
  ) {
    super(message);
    this.name = 'MetricsRunError';
  }
}

export interface MetricsLoopDeps {
  /** Tek sayfa ölçümü; `timeoutMs` içinde bitmezse reddetmelidir. */
  readonly measure: (url: string, timeoutMs: number) => Promise<LhrLike>;
  readonly budget: Budget;
  readonly engine: string;
  readonly onPage?: (done: number, total: number, url: string) => void;
  /** Tek ölçümün sınırı; varsayılan metricsPageMaxMs() (ortamdan). */
  readonly pageMaxMs?: number;
}

function statusOf(planned: number, measured: number): MetricsStatus {
  if (planned === 0) return 'disabled';
  if (measured === planned) return 'complete';
  return measured === 0 ? 'skipped' : 'partial';
}

const shortError = (err: unknown): string => errorMessage(err).replace(/\s+/g, ' ').slice(0, 200);

/** Sıralı ölçüm döngüsü: kalan bütçe METRICS_PAGE_BUDGET_MS altına inince kalan sayfalar atlanır (rapor "partial"). */
export async function runMetricsLoop(targets: readonly MetricTarget[], deps: MetricsLoopDeps): Promise<ReportMetrics> {
  const pages: PageMetrics[] = [];
  const notes: string[] = [];
  let attempted = 0;
  const pageMaxMs = deps.pageMaxMs ?? metricsPageMaxMs();
  for (const target of targets) {
    if (deps.budget.remainingMs() < METRICS_PAGE_BUDGET_MS) break;
    attempted += 1;
    try {
      const lhr = await deps.measure(target.url, deps.budget.cap(pageMaxMs));
      if (lhr.runtimeError) throw new MetricsRunError(`Lighthouse ${lhr.runtimeError.code}`, false);
      pages.push(extractPageMetrics(lhr, target));
    } catch (err) {
      notes.push(`${target.url}: ${shortError(err)}`);
      if (err instanceof MetricsRunError && err.outOfTime) break;
    } finally {
      deps.onPage?.(attempted, targets.length, target.url);
    }
  }
  const skippedForTime = targets.length - attempted;
  if (skippedForTime > 0) notes.push(`Süre bütçesi yetmedi: ${skippedForTime} sayfa ölçülmedi.`);
  return {
    status: statusOf(targets.length, pages.length),
    engine: deps.engine,
    formFactor: METRICS_FORM_FACTOR,
    throttling: METRICS_THROTTLING,
    planned: targets.length,
    measured: pages.length,
    skippedForTime,
    pages,
    summary: summarizeMetrics(pages),
    notes,
  };
}
