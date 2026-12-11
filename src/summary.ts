import { IMPACT_LABEL_TR, ruleTextTr } from './rule-text-tr.js';
import { TEMPLATE_LABEL_TR, type Finding, type Impact, type Template, type TemplateSummary } from './types.js';

/** "İlk bulgular" e-postası için kısa, dürüst özet. Rapor JSON'unda `summary` alanı. */

export const SUMMARY_TOP_FINDINGS = 3;
/** Deque (2021, 13.000+ sayfa): otomatik test, denetimde bulunan sorunların ~%57'sini yakaladı. */
export const AUTOMATED_COVERAGE_PCT = 57;
export const HONESTY_NOTE_TR =
  `Bu sonuçlar otomatik taramadan gelir. Otomatik araçlar erişilebilirlik sorunlarının yaklaşık %${AUTOMATED_COVERAGE_PCT}'sini yakalayabilir; ` +
  'klavye akışı, ekran okuyucu deneyimi ve içeriğin anlamı manuel denetim gerektirir. Bu özet WCAG/EAA uyum beyanı değildir.';

export interface SummaryFinding {
  readonly ruleId: string;
  readonly impact: Impact;
  readonly impactTr: string;
  readonly wcag: readonly string[];
  readonly title: string;
  readonly description: string;
  readonly pagesAffected: number;
  readonly templates: readonly string[];
  readonly inFunnel: boolean;
  readonly helpUrl: string;
}

export interface TemplateScanned {
  readonly template: Template;
  readonly label: string;
  readonly pages: number;
}

export interface ReportSummary {
  readonly target: string;
  readonly scannedAt: string;
  /** YYYY-MM-DD (UTC). */
  readonly date: string;
  readonly score: number | null;
  readonly scoreReliable: boolean;
  readonly scoreCaveat: string | null;
  readonly templatesScanned: readonly TemplateScanned[];
  /** Yalnız WCAG kategorisindeki bulgulardan. */
  readonly topFindings: readonly SummaryFinding[];
  /** WCAG kategorisindeki bulgu (kural) sayısı. */
  readonly totalFindings: number;
  /** Ayrı sayılan best-practice bulgu (kural) sayısı; skora girmez. */
  readonly bestPracticeCount: number;
  /** "İncelenmeli" (axe incomplete) kural sayısı; ihlal değildir. */
  readonly needsReviewCount: number;
  /** IBM'e özgü bulgu (kural) sayısı: ikinci motorun tek başına bulduğu WCAG ihlalleri; skora ve totalFindings'e girmez. */
  readonly ibmOnlyCount: number;
  /** İki motorun aynı öğe + ölçütte doğruladığı (en az bir düğüm) skora giren bulgu sayısı. */
  readonly confirmedCount: number;
  readonly automatedCoveragePct: number;
  readonly honestyNote: string;
}

const IMPACT_RANK: Readonly<Record<Impact, number>> = { critical: 4, serious: 3, moderate: 2, minor: 1 };

/** "En kritik": önce etki düzeyi, eşitse öncelik puanı (yaygınlık × akış), sonra öğe sayısı. */
export function mostCritical(findings: readonly Finding[], n: number): Finding[] {
  return findings
    .toSorted((a, b) => IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact] || b.priority - a.priority || b.nodeCount - a.nodeCount)
    .slice(0, n);
}

function toSummaryFinding(f: Finding): SummaryFinding {
  const text = ruleTextTr(f.ruleId, f.help);
  return {
    ruleId: f.ruleId,
    impact: f.impact,
    impactTr: IMPACT_LABEL_TR[f.impact],
    wcag: f.wcag,
    title: text.title,
    description: text.description,
    pagesAffected: f.pages.length,
    templates: f.templates.map((t) => TEMPLATE_LABEL_TR[t]),
    inFunnel: f.inFunnel,
    helpUrl: f.helpUrl,
  };
}

export function buildSummary(input: {
  readonly target: string;
  readonly startedAt: string;
  readonly score: number | null;
  readonly scoreCaveat: string | null;
  readonly templates: readonly TemplateSummary[];
  readonly findings: readonly Finding[];
  readonly needsReviewCount: number;
}): ReportSummary {
  const wcag = input.findings.filter((f) => f.category === 'wcag' && f.scoreEligible);
  const ibmOnly = input.findings.filter((f) => f.engines.length === 1 && f.engines[0] === 'ibm');
  return {
    target: input.target,
    scannedAt: input.startedAt,
    date: input.startedAt.slice(0, 10),
    score: input.score,
    scoreReliable: input.score !== null && input.scoreCaveat === null,
    scoreCaveat: input.scoreCaveat,
    templatesScanned: input.templates.map((t) => ({ template: t.template, label: TEMPLATE_LABEL_TR[t.template], pages: t.pagesScanned })),
    topFindings: mostCritical(wcag, SUMMARY_TOP_FINDINGS).map(toSummaryFinding),
    totalFindings: wcag.length,
    bestPracticeCount: input.findings.filter((f) => f.category === 'best-practice').length,
    needsReviewCount: input.needsReviewCount,
    ibmOnlyCount: ibmOnly.length,
    confirmedCount: wcag.filter((f) => f.confirmedBy >= 2).length,
    automatedCoveragePct: AUTOMATED_COVERAGE_PCT,
    honestyNote: HONESTY_NOTE_TR,
  };
}
