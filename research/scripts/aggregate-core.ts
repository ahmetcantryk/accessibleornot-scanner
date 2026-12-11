import { IMPACTS, type ImpactCounts, type SiteResult } from './site-result.js';

/** Parça sonuçlarını tek özete çevirir: düz CSV satırları + başlık istatistikleri (saf, test edilebilir). */

const sum = (c: ImpactCounts): number => IMPACTS.reduce((a, i) => a + c[i], 0);

/** Mobil görünümde (Lighthouse'un ölçtüğü görünüm) başarısız axe WCAG kuralları; eski kayıtlarda görünüm yoksa sayılmaz. */
export const mobileRules = (r: SiteResult): number => r.axeWcagRuleList.filter((x) => x.viewports?.includes('mobile')).length;

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = values.toSorted((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? null) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

const pct = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

export const CSV_COLUMNS = [
  'input_url', 'final_url', 'status', 'error', 'duration_ms', 'viewports_scanned', 'time_limit_hit', 'consent_banner',
  'axe_wcag_rules', 'axe_rules_critical', 'axe_rules_serious', 'axe_rules_moderate', 'axe_rules_minor',
  'axe_wcag_rules_mobile', 'axe_wcag_nodes', 'axe_nodes_critical', 'axe_nodes_serious', 'axe_nodes_moderate', 'axe_nodes_minor',
  'top_rules', 'axe_best_practice_rules', 'ibm_ran', 'ibm_issues', 'ibm_confirmed_nodes', 'ibm_only_wcag_rules',
  'needs_review_rules', 'needs_review_nodes',
  'lh_status', 'lh_accessibility', 'lh_performance', 'lh_best_practices', 'lh_seo', 'lcp_ms', 'cls', 'tbt_ms',
  'lh_failed_a11y_weighted', 'lh_failed_a11y_unweighted', 'axe_version', 'ibm_version', 'lighthouse_engine',
] as const;

type Cell = string | number | boolean | null;

export function csvRow(r: SiteResult): Cell[] {
  const lh = r.lighthouse;
  return [
    r.inputUrl, r.finalUrl, r.status, r.error, r.durationMs, r.viewportsScanned, r.timeLimitHit, r.consentBanner,
    sum(r.axeWcagRules), r.axeWcagRules.critical, r.axeWcagRules.serious, r.axeWcagRules.moderate, r.axeWcagRules.minor,
    mobileRules(r), sum(r.axeWcagNodes), r.axeWcagNodes.critical, r.axeWcagNodes.serious, r.axeWcagNodes.moderate, r.axeWcagNodes.minor,
    r.axeWcagRuleList.slice(0, 5).map((x) => `${x.rule}:${x.nodes}`).join(' '), r.axeBestPracticeRules,
    r.ibm?.ran ?? null, r.ibm?.issues ?? null, r.ibm?.confirmedNodes ?? null, r.ibm?.ibmOnlyWcagRules ?? null,
    r.needsReviewRules, r.needsReviewNodes,
    lh.status, lh.accessibility, lh.performance, lh.bestPractices, lh.seo, lh.lcpMs, lh.cls, lh.tbtMs,
    lh.failedA11yAuditsWeighted?.join(' ') ?? null, lh.failedA11yAuditsUnweighted?.join(' ') ?? null,
    r.engines.axe, r.engines.ibm, r.engines.lighthouse,
  ];
}

const cell = (v: Cell): string => {
  const s = v === null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: readonly SiteResult[]): string {
  return `${[CSV_COLUMNS.join(','), ...rows.map((r) => csvRow(r).map(cell).join(','))].join('\n')}\n`;
}

function ruleFrequency(sites: readonly SiteResult[], pick: (s: SiteResult) => readonly string[], top = 15): { rule: string; sites: number; pct: number | null }[] {
  const counts = new Map<string, number>();
  for (const s of sites) for (const rule of new Set(pick(s))) counts.set(rule, (counts.get(rule) ?? 0) + 1);
  return [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([rule, n]) => ({ rule, sites: n, pct: pct(n, sites.length) }));
}

const nums = (xs: readonly (number | null)[]): number[] => xs.filter((x): x is number => x !== null);

function groupStats(group: readonly SiteResult[]) {
  const withViolations = group.filter((s) => sum(s.axeWcagRules) > 0);
  const withSerious = group.filter((s) => s.axeWcagRules.critical + s.axeWcagRules.serious > 0);
  return {
    sites: group.length,
    withAxeWcagViolations: withViolations.length,
    withAxeWcagViolationsPct: pct(withViolations.length, group.length),
    withAxeWcagViolationsOnMobile: group.filter((s) => mobileRules(s) > 0).length,
    withCriticalOrSerious: withSerious.length,
    withCriticalOrSeriousPct: pct(withSerious.length, group.length),
    withIbmConfirmed: group.filter((s) => (s.ibm?.confirmedNodes ?? 0) > 0).length,
    withIbmOnlyWcag: group.filter((s) => (s.ibm?.ibmOnlyWcagRules ?? 0) > 0).length,
    medianAxeWcagRules: median(group.map((s) => sum(s.axeWcagRules))),
    medianAxeWcagNodes: median(group.map((s) => sum(s.axeWcagNodes))),
    medianAxeWcagRulesAmongViolating: median(withViolations.map((s) => sum(s.axeWcagRules))),
    medianAxeWcagNodesAmongViolating: median(withViolations.map((s) => sum(s.axeWcagNodes))),
    medianNeedsReviewRules: median(group.map((s) => s.needsReviewRules)),
    medianNeedsReviewNodes: median(group.map((s) => s.needsReviewNodes)),
    medianPerformance: median(nums(group.map((s) => s.lighthouse.performance))),
    medianLcpMs: median(nums(group.map((s) => s.lighthouse.lcpMs))),
    medianTbtMs: median(nums(group.map((s) => s.lighthouse.tbtMs))),
    medianCls: median(nums(group.map((s) => s.lighthouse.cls))),
    topAxeWcagRules: ruleFrequency(group, (s) => s.axeWcagRuleList.map((r) => r.rule)),
    topAxeBestPracticeRules: ruleFrequency(group, (s) => s.axeBestPracticeRuleList, 10),
    topIbmOnlyWcagRules: ruleFrequency(group, (s) => s.ibm?.ibmOnlyWcagRuleList ?? [], 10),
    topLighthouseFailedUnweighted: ruleFrequency(group, (s) => s.lighthouse.failedA11yAuditsUnweighted ?? [], 10),
  };
}

export function summarize(rows: readonly SiteResult[]) {
  const byStatus: Record<string, number> = {};
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const ok = rows.filter((r) => r.status === 'ok');
  const measured = ok.filter((r) => r.lighthouse.accessibility !== null);
  const lh100 = measured.filter((r) => r.lighthouse.accessibility === 100);
  const lh90to99 = measured.filter((r) => (r.lighthouse.accessibility ?? 0) >= 90 && (r.lighthouse.accessibility ?? 0) < 100);
  const below90 = measured.filter((r) => (r.lighthouse.accessibility ?? 0) < 90);
  return {
    sites: rows.length,
    byStatus,
    scannedOk: ok.length,
    scannedOkPct: pct(ok.length, rows.length),
    lighthouseMeasured: measured.length,
    lighthouseA11yMedian: median(nums(measured.map((r) => r.lighthouse.accessibility))),
    lighthouseA11yBands: { score100: lh100.length, score90to99: lh90to99.length, below90: below90.length },
    timeLimitHit: rows.filter((r) => r.timeLimitHit).length,
    medianDurationMs: median(nums(rows.map((r) => r.durationMs))),
    groups: { allOk: groupStats(ok), lighthouse100: groupStats(lh100), lighthouse90to99: groupStats(lh90to99), lighthouseBelow90: groupStats(below90) },
  };
}

/**
 * Aynı site için birden çok sonuç (ör. yeniden deneme koşusu): taranmış > taranmamış, Lighthouse ölçülmüş > ölçülmemiş,
 * sonra daha yeni. Tekrar deneme yalnız eksikleri tamamlar; iyi bir sonucu daha kötüsüyle ezmez.
 */
export function betterResult(a: SiteResult, b: SiteResult): SiteResult {
  const rank = (r: SiteResult): number => (r.status === 'ok' ? 2 : 0) + (r.lighthouse.accessibility !== null ? 1 : 0);
  if (rank(a) !== rank(b)) return rank(a) > rank(b) ? a : b;
  return (b.startedAt ?? '') >= (a.startedAt ?? '') ? b : a;
}
