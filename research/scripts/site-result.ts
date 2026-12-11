import type { Report } from '../../src/report.js';
import type { Finding, Impact, ViewportName } from '../../src/types.js';

/**
 * Araştırma taramasının site başına KOMPAKT sonucu: yalnız sayılar, kural kimlikleri, puanlar.
 * Üçüncü taraf sayfa içeriği (HTML örnekleri, seçiciler, metin, iç sayfa URL'leri) bilerek alınmaz.
 */

export const IMPACTS: readonly Impact[] = ['critical', 'serious', 'moderate', 'minor'];

export type SiteStatus = 'ok' | 'robots-disallowed' | 'blocked' | 'home-error' | 'no-pages-scanned' | 'timeout' | 'crash' | 'bad-input';

export type ImpactCounts = Readonly<Record<Impact, number>>;

export interface RuleCount {
  readonly rule: string;
  readonly nodes: number;
  readonly impact: Impact;
  /** Kuralın başarısız olduğu görünümler (Lighthouse yalnız mobilde ölçer). */
  readonly viewports: readonly ViewportName[];
}

export interface SiteResult {
  readonly schema: 'aon-research-site/1';
  readonly inputUrl: string;
  readonly finalUrl: string | null;
  readonly status: SiteStatus;
  readonly error: string | null;
  readonly durationMs: number | null;
  readonly startedAt: string | null;
  readonly mode: string | null;
  readonly viewportsScanned: number;
  readonly timeLimitHit: boolean;
  readonly consentBanner: string | null;
  readonly engines: { readonly axe: string | null; readonly ibm: string | null; readonly lighthouse: string | null };
  /** axe WCAG kategorisi (wcag2a/aa, 21a/aa, 22aa): ihlal edilen kural sayısı ve düğüm sayısı, etkiye göre. */
  readonly axeWcagRules: ImpactCounts;
  readonly axeWcagNodes: ImpactCounts;
  readonly axeWcagRuleList: readonly RuleCount[];
  /** axe best-practice kategorisi (WCAG ölçütü değil). */
  readonly axeBestPracticeRules: number;
  readonly axeBestPracticeRuleList: readonly string[];
  /** IBM Equal Access: axe bulgusunu aynı öğe + ölçütte doğrulayan düğüm toplamı ve yalnız IBM'in bulduğu WCAG kuralları. */
  readonly ibm: { readonly ran: boolean; readonly issues: number; readonly confirmedNodes: number; readonly ibmOnlyWcagRules: number; readonly ibmOnlyWcagRuleList: readonly string[] } | null;
  /** axe "incomplete": insan incelemesi gereken kural sayısı ve düğüm toplamı (ihlal değil). */
  readonly needsReviewRules: number;
  readonly needsReviewNodes: number;
  readonly lighthouse: {
    readonly status: string;
    readonly accessibility: number | null;
    readonly performance: number | null;
    readonly bestPractices: number | null;
    readonly seo: number | null;
    readonly lcpMs: number | null;
    readonly cls: number | null;
    readonly tbtMs: number | null;
    readonly failedA11yAuditsWeighted: readonly string[] | null;
    readonly failedA11yAuditsUnweighted: readonly string[] | null;
    readonly note: string | null;
  };
}

const zeroImpacts = (): Record<Impact, number> => ({ critical: 0, serious: 0, moderate: 0, minor: 0 });

const shortText = (s: string | null | undefined, max = 200): string | null => (s ? s.replace(/\s+/g, ' ').trim().slice(0, max) : null);

/** Hata metninden URL'leri ve sayfa içeriği olabilecek uzun parçaları ayıklar. */
export const sanitizeError = (s: string | null | undefined): string | null => shortText(s?.replace(/https?:\/\/\S+/g, '<url>') ?? null);

const isAxe = (f: Finding): boolean => f.engines.includes('axe');

function statusOf(r: Report): { status: SiteStatus; error: string | null } {
  const d = r.discovery;
  if (!d.robots.homeAllowed) return { status: 'robots-disallowed', error: 'robots.txt disallows the home page for this bot' };
  if (d.homeStatus === 'blocked') return { status: 'blocked', error: sanitizeError(d.notes.find((n) => n.startsWith('Ana sayfa')) ?? 'bot protection') };
  if (d.homeStatus === 'error') return { status: 'home-error', error: sanitizeError(d.notes.find((n) => n.startsWith('Ana sayfa')) ?? 'home page failed') };
  if (r.quality.scanned === 0) return { status: 'no-pages-scanned', error: sanitizeError(r.pages.find((p) => p.error)?.error ?? null) };
  return { status: 'ok', error: null };
}

export function siteResultFromReport(inputUrl: string, r: Report): SiteResult {
  const { status, error } = statusOf(r);
  const axeWcag = r.findings.filter((f) => isAxe(f) && f.category === 'wcag');
  const axeBp = r.findings.filter((f) => isAxe(f) && f.category === 'best-practice');
  const ibmOnlyWcag = r.findings.filter((f) => !isAxe(f) && f.engines.includes('ibm') && f.category === 'wcag');
  const rules = zeroImpacts();
  const nodes = zeroImpacts();
  for (const f of axeWcag) {
    rules[f.impact] += 1;
    nodes[f.impact] += f.nodeCount;
  }
  const scanned = r.pages.filter((p) => p.status === 'scanned');
  const home = r.metrics.pages.find((p) => p.isHome) ?? r.metrics.pages[0] ?? null;
  const ibmEnabled = r.engines.enabled.includes('ibm');
  return {
    schema: 'aon-research-site/1',
    inputUrl,
    finalUrl: scanned[0]?.finalUrl ?? r.target,
    status,
    error,
    durationMs: r.durationMs,
    startedAt: r.startedAt,
    mode: r.mode,
    viewportsScanned: scanned.length,
    timeLimitHit: r.limits.timeLimitHit,
    consentBanner: scanned.find((p) => p.viewport === 'desktop')?.consentBanner ?? scanned[0]?.consentBanner ?? null,
    engines: { axe: r.tool.engines.axe, ibm: r.tool.engines.ibm, lighthouse: r.metrics.engine },
    axeWcagRules: rules,
    axeWcagNodes: nodes,
    axeWcagRuleList: axeWcag.map((f) => ({ rule: f.ruleId, nodes: f.nodeCount, impact: f.impact, viewports: f.viewports })).toSorted((a, b) => b.nodes - a.nodes),
    axeBestPracticeRules: axeBp.length,
    axeBestPracticeRuleList: axeBp.map((f) => f.ruleId),
    ibm: ibmEnabled
      ? { ran: r.engines.ibm.pagesRun > 0, issues: r.engines.ibm.issues, confirmedNodes: r.engines.ibm.confirmed, ibmOnlyWcagRules: ibmOnlyWcag.length, ibmOnlyWcagRuleList: ibmOnlyWcag.map((f) => f.ruleId) }
      : null,
    needsReviewRules: r.needsReview.length,
    needsReviewNodes: r.needsReview.reduce((a, n) => a + n.count, 0),
    lighthouse: {
      status: r.metrics.status,
      accessibility: home?.accessibility ?? null,
      performance: home?.performance ?? null,
      bestPractices: home?.bestPractices ?? null,
      seo: home?.seo ?? null,
      lcpMs: home?.lcpMs ?? null,
      cls: home?.clsScore ?? null,
      tbtMs: home?.tbtMs ?? null,
      failedA11yAuditsWeighted: home?.accessibilityFailedAudits?.weighted ?? null,
      failedA11yAuditsUnweighted: home?.accessibilityFailedAudits?.unweighted ?? null,
      note: home ? null : sanitizeError(r.metrics.notes[0] ?? null),
    },
  };
}

/** Tarama hiç rapor üretemediğinde (zaman aşımı, çökme, geçersiz girdi) kayıt. */
export function failedSiteResult(inputUrl: string, status: SiteStatus, error: string | null, durationMs: number | null): SiteResult {
  return {
    schema: 'aon-research-site/1',
    inputUrl,
    finalUrl: null,
    status,
    error: sanitizeError(error),
    durationMs,
    startedAt: null,
    mode: null,
    viewportsScanned: 0,
    timeLimitHit: false,
    consentBanner: null,
    engines: { axe: null, ibm: null, lighthouse: null },
    axeWcagRules: zeroImpacts(),
    axeWcagNodes: zeroImpacts(),
    axeWcagRuleList: [],
    axeBestPracticeRules: 0,
    axeBestPracticeRuleList: [],
    ibm: null,
    needsReviewRules: 0,
    needsReviewNodes: 0,
    lighthouse: { status: 'disabled', accessibility: null, performance: null, bestPractices: null, seo: null, lcpMs: null, cls: null, tbtMs: null, failedA11yAuditsWeighted: null, failedA11yAuditsUnweighted: null, note: null },
  };
}
