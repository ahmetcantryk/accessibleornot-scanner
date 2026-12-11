import { MAX_NEEDS_REVIEW_SAMPLES } from './config.js';
import { ruleTextTr } from './rule-text-tr.js';
import { TEMPLATES, type Impact, type NeedsReviewItem, type NeedsReviewSample, type PageScan, type Template } from './types.js';

/**
 * axe "incomplete" sonuçlarını kural bazında birleştirir: otomatik karar verilemeyen, insan
 * incelemesi gereken düğümler. İhlal değildir; skora ve "en kritik" listesine girmez.
 */

const IMPACT_RANK: Readonly<Record<Impact, number>> = { critical: 4, serious: 3, moderate: 2, minor: 1 };

interface Acc {
  readonly item: { ruleId: string; impact: Impact; category: NeedsReviewItem['category']; help: string };
  readonly templates: ReadonlySet<Template>;
  readonly count: number;
  readonly samples: readonly NeedsReviewSample[];
}

function addSamples(existing: readonly NeedsReviewSample[], url: string, incoming: readonly { target: string; html: string }[]): NeedsReviewSample[] {
  const seen = new Set(existing.map((s) => `${s.url}|${s.selector}`));
  const fresh = incoming
    .map((n) => ({ url, selector: n.target, html: n.html }))
    .filter((s) => !seen.has(`${s.url}|${s.selector}`));
  return [...existing, ...fresh].slice(0, MAX_NEEDS_REVIEW_SAMPLES);
}

export function aggregateNeedsReview(scans: readonly PageScan[]): NeedsReviewItem[] {
  const byRule = scans
    .filter((s) => s.status === 'scanned')
    .flatMap((scan) => scan.incomplete.map((r) => ({ scan, r })))
    .reduce((acc, { scan, r }) => {
      const prev = acc.get(r.ruleId);
      const worse = !prev || IMPACT_RANK[r.impact] > IMPACT_RANK[prev.item.impact];
      const next: Acc = {
        item: worse ? { ruleId: r.ruleId, impact: r.impact, category: r.category, help: r.help } : prev.item,
        templates: new Set([...(prev?.templates ?? []), scan.template]),
        count: (prev?.count ?? 0) + r.nodeCount,
        samples: addSamples(prev?.samples ?? [], scan.url, r.samples),
      };
      return new Map(acc).set(r.ruleId, next);
    }, new Map<string, Acc>());
  return [...byRule.values()]
    .map((a): NeedsReviewItem => {
      const text = ruleTextTr(a.item.ruleId, a.item.help);
      return {
        ruleId: a.item.ruleId,
        impact: a.item.impact,
        category: a.item.category,
        templates: TEMPLATES.filter((t) => a.templates.has(t)),
        count: a.count,
        samples: a.samples,
        titleTr: text.title,
        descriptionTr: text.description,
      };
    })
    .toSorted((a, b) => IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact] || b.count - a.count || a.ruleId.localeCompare(b.ruleId));
}
