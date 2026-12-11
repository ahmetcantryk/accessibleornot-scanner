import { FUNNEL_MULTIPLIER, FUNNEL_TEMPLATE_WEIGHT, IMPACT_WEIGHT } from './config.js';
import { ruleTextEn } from './engine-merge.js';
import { ENGINE_NAMES } from './engines.js';
import { findingTextTr } from './rule-text-tr.js';
import { FUNNEL_TEMPLATES, TEMPLATES, type Finding, type PageScan, type RuleViolation, type Template, type TemplateSummary, type ViewportName } from './types.js';

/**
 * Öncelik = etki ağırlığı × etkilenen benzersiz sayfa sayısı × (sepet/ödeme varsa 1.5).
 * Sayfa sayısı görüntü alanından bağımsızdır (aynı URL masaüstü+mobilde 1 sayılır).
 */
export function priorityScore(impact: Finding['impact'], affectedPages: number, inFunnel: boolean): number {
  const raw = IMPACT_WEIGHT[impact] * affectedPages * (inFunnel ? FUNNEL_MULTIPLIER : 1);
  return Math.round(raw * 10) / 10;
}

const IMPACT_RANK = { critical: 4, serious: 3, moderate: 2, minor: 1 } as const;

export function aggregateFindings(scans: readonly PageScan[]): Finding[] {
  const byRule = new Map<string, PageScan['violations'][number][]>();
  const meta = new Map<string, { pages: Set<string>; templates: Set<Template>; viewports: Set<ViewportName> }>();
  for (const scan of scans.filter((s) => s.status === 'scanned')) {
    for (const v of scan.violations) {
      byRule.set(v.ruleId, [...(byRule.get(v.ruleId) ?? []), v]);
      const m = meta.get(v.ruleId) ?? { pages: new Set(), templates: new Set(), viewports: new Set() };
      m.pages.add(scan.url);
      m.templates.add(scan.template);
      m.viewports.add(scan.viewport);
      meta.set(v.ruleId, m);
    }
  }
  const findings = [...byRule.entries()].map(([ruleId, occurrences]): Finding => {
    const m = meta.get(ruleId)!;
    const worst = occurrences.reduce((a, b) => (IMPACT_RANK[b.impact] > IMPACT_RANK[a.impact] ? b : a));
    const templates = TEMPLATES.filter((t) => m.templates.has(t));
    const inFunnel = templates.some((t) => FUNNEL_TEMPLATES.has(t));
    const engines = ENGINE_NAMES.filter((e) => occurrences.some((o) => o.engines.includes(e)));
    const text = findingTextTr({ ruleId, engineRuleId: worst.engineRuleId, engines, help: worst.help });
    const textEn = ruleTextEn(occurrences);
    return {
      ruleId,
      engineRuleId: worst.engineRuleId,
      engines,
      confirmedBy: engines.length,
      scoreEligible: occurrences.every((o) => o.scoreEligible),
      impact: worst.impact,
      category: worst.category,
      help: worst.help,
      helpUrl: worst.helpUrl,
      wcag: worst.wcag,
      templates,
      pages: [...m.pages],
      viewports: [...m.viewports],
      nodeCount: occurrences.reduce((sum, o) => sum + o.nodeCount, 0),
      inFunnel,
      priority: priorityScore(worst.impact, m.pages.size, inFunnel),
      confirmedNodes: occurrences.reduce((sum, o) => sum + o.confirmedNodes, 0),
      samples: worst.samples,
      titleTr: text.title,
      descriptionTr: text.description,
      titleEn: textEn.title,
      descriptionEn: textEn.description,
    };
  });
  return findings.toSorted((a, b) => b.priority - a.priority || b.nodeCount - a.nodeCount);
}

/**
 * Sayfa skoru = 100 × geçen kural / (geçen kural + Σ ihlal edilen kuralın etki ağırlığı).
 * "Ağırlıklı kural geçme oranı"dır; yasal uyum beyanı değildir.
 * Yalnız WCAG kategorisi sayılır: best-practice ihlalleri (ve geçişleri) skoru etkilemez.
 */
export function pageScore(scan: PageScan): number | null {
  if (scan.status !== 'scanned') return null;
  const penalty = wcagViolations(scan).reduce((sum, v) => sum + IMPACT_WEIGHT[v.impact], 0);
  const denominator = scan.passedRules + penalty;
  return denominator === 0 ? 100 : (100 * scan.passedRules) / denominator;
}

/** Skora giren ihlal: WCAG kategorisi ve skora uygun (IBM'e özgü bulgular kalibrasyona kadar dışarıda). */
export const isScored = (v: Pick<RuleViolation, 'category' | 'scoreEligible'>): boolean => v.category === 'wcag' && v.scoreEligible;

const wcagViolations = (scan: PageScan): PageScan['violations'] => scan.violations.filter(isScored);

function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

export function summarizeTemplates(scans: readonly PageScan[]): TemplateSummary[] {
  return TEMPLATES.map((template): TemplateSummary => {
    const own = scans.filter((s) => s.template === template && s.status === 'scanned');
    const score = mean(own.map(pageScore).filter((s): s is number => s !== null));
    return {
      template,
      pagesScanned: new Set(own.map((s) => s.url)).size,
      score: score === null ? null : Math.round(score),
      violationRules: new Set(own.flatMap((s) => wcagViolations(s).map((v) => v.ruleId))).size,
      violationNodes: own.reduce((sum, s) => sum + wcagViolations(s).reduce((n, v) => n + v.nodeCount, 0), 0),
      bestPracticeRules: new Set(own.flatMap((s) => s.violations.filter((v) => v.category === 'best-practice').map((v) => v.ruleId))).size,
    };
  }).filter((t) => t.pagesScanned > 0);
}

/** Site skoru: şablon skorlarının ağırlıklı ortalaması (sepet/ödeme ×1.5). */
export function siteScore(templates: readonly TemplateSummary[]): number | null {
  const scored = templates.filter((t): t is TemplateSummary & { score: number } => t.score !== null);
  if (scored.length === 0) return null;
  const weight = (t: Template): number => (FUNNEL_TEMPLATES.has(t) ? FUNNEL_TEMPLATE_WEIGHT : 1);
  const total = scored.reduce((sum, t) => sum + t.score * weight(t.template), 0);
  const weights = scored.reduce((sum, t) => sum + weight(t.template), 0);
  return Math.round(total / weights);
}
