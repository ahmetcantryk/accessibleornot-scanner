import type { RuleCategory } from './types.js';

/** axe etiketi (wcag143, wcag1410) -> WCAG başarı ölçütü numarası (1.4.3, 1.4.10). */
export function wcagCriteriaFromTags(tags: readonly string[]): string[] {
  const criteria = tags
    .map((tag) => /^wcag(\d)(\d)(\d{1,2})$/.exec(tag))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => `${m[1]}.${m[2]}.${m[3]}`);
  return [...new Set(criteria)];
}

/** WCAG 2.0/2.1/2.2 düzey etiketleri: wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa (wcag2aaa da eşleşir). */
const WCAG_LEVEL_TAG = /^wcag2[12]?a{1,3}$/;

/** Kuralın etiketlerinde WCAG 2.x düzey etiketi varsa 'wcag', yoksa 'best-practice'. */
export function ruleCategory(tags: readonly string[]): RuleCategory {
  return tags.some((t) => WCAG_LEVEL_TAG.test(t)) ? 'wcag' : 'best-practice';
}
