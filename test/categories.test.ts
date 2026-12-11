import { describe, expect, it } from 'vitest';
import type { Result } from 'axe-core';
import { completedPayload, MAX_RESULT_BYTES } from '../src/api-client.js';
import { MAX_NEEDS_REVIEW_SAMPLES } from '../src/config.js';
import { aggregateNeedsReview } from '../src/needs-review.js';
import { pageScore, summarizeTemplates } from '../src/priority.js';
import { buildReport, renderMarkdown, type Report } from '../src/report.js';
import { RULE_TEXT_TR } from '../src/rule-text-tr.js';
import { countPasses, toIncomplete, toViolation } from '../src/scan.js';
import type { PageScan } from '../src/types.js';
import { ruleCategory } from '../src/wcag.js';
import { fakeDiscovery, incompleteRule, pageScan, violation } from './fixtures.js';

const ORIGIN = 'https://magaza.com';

const axeResult = (id: string, tags: string[], targets: string[] = ['#a']): Result =>
  ({
    id,
    impact: 'moderate',
    tags,
    description: '',
    help: `${id} help`,
    helpUrl: '',
    nodes: targets.map((t) => ({ target: [t], html: `<div id="${t}">`, failureSummary: 'x', any: [], all: [], none: [], impact: 'moderate' })),
  }) as unknown as Result;

const report = (scans: PageScan[]): Report =>
  buildReport({ target: ORIGIN, startedAt: new Date('2026-10-07T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans, requestsMade: 3 });

describe('kural kategorisi (wcag / best-practice)', () => {
  it('WCAG 2.x düzey etiketi olan kural wcag, olmayan best-practice', () => {
    expect(ruleCategory(['cat.text-alternatives', 'wcag2a', 'wcag111'])).toBe('wcag');
    expect(ruleCategory(['wcag21aa', 'wcag1410'])).toBe('wcag');
    expect(ruleCategory(['wcag22aa', 'wcag258'])).toBe('wcag');
    expect(ruleCategory(['cat.semantics', 'best-practice'])).toBe('best-practice');
    expect(ruleCategory(['cat.keyboard', 'best-practice', 'experimental'])).toBe('best-practice');
    expect(ruleCategory([])).toBe('best-practice');
  });

  it('axe sonucundan ihlal ve incelenmeli kaydı kategoriyle üretilir; geçişler kategoriye göre sayılır', () => {
    expect(toViolation(axeResult('region', ['cat.keyboard', 'best-practice'])).category).toBe('best-practice');
    expect(toViolation(axeResult('image-alt', ['wcag2a', 'wcag111'])).category).toBe('wcag');
    const inc = toIncomplete(axeResult('color-contrast', ['wcag2aa', 'wcag143'], ['#a', '#b', '#c', '#d']));
    expect(inc).toMatchObject({ ruleId: 'color-contrast', category: 'wcag', nodeCount: 4 });
    expect(inc.samples).toHaveLength(3);
    expect(inc.samples[0]).toEqual({ target: '#a', html: '<div id="#a">' });
    const passes = [axeResult('a', ['wcag2a']), axeResult('b', ['best-practice']), axeResult('c', ['wcag21aa'])];
    expect(countPasses(passes)).toEqual({ wcag: 2, bestPractice: 1 });
  });

  it('best-practice ihlalleri sayfa ve şablon skorunu etkilemez', () => {
    const wcagOnly = pageScan(`${ORIGIN}/`, 'other', [violation('image-alt', 'critical')]);
    const withBp = pageScan(`${ORIGIN}/`, 'other', [
      violation('image-alt', 'critical'),
      violation('region', 'critical', []),
      violation('heading-order', 'moderate', []),
    ]);
    expect(pageScore(withBp)).toBe(pageScore(wcagOnly));
    const [t] = summarizeTemplates([withBp]);
    expect(t).toMatchObject({ violationRules: 1, bestPracticeRules: 2 });
  });

  it('summary.top3 yalnız WCAG bulgularından; best-practice ayrı sayılır', () => {
    const r = report([
      pageScan(`${ORIGIN}/`, 'other', [
        violation('region', 'critical', [], 40),
        violation('landmark-one-main', 'critical', [], 1),
        violation('color-contrast', 'serious', ['1.4.3']),
      ]),
      pageScan(`${ORIGIN}/cart`, 'cart', [violation('skip-link', 'critical', []), violation('label', 'critical', ['4.1.2'])]),
    ]);
    expect(r.findings).toHaveLength(5);
    expect(r.summary.topFindings.map((f) => f.ruleId)).toEqual(['label', 'color-contrast']);
    expect(r.summary.totalFindings).toBe(2);
    expect(r.summary.bestPracticeCount).toBe(3);
    const bp = r.findings.filter((f) => f.category === 'best-practice').map((f) => f.ruleId);
    expect(bp.toSorted()).toEqual(['landmark-one-main', 'region', 'skip-link']);
  });
});

describe('incelenmeli (needsReview)', () => {
  it('kural bazında birleşir: sayı toplanır, örnek en fazla 3 ve tekrarsız, Türkçe metin eklenir', () => {
    const scans = [
      pageScan(`${ORIGIN}/p/1`, 'product', [], [incompleteRule('color-contrast', 'serious', ['#a', '#b'])]),
      pageScan(`${ORIGIN}/p/1`, 'product', [], [incompleteRule('color-contrast', 'serious', ['#a', '#b'])], 'mobile'),
      pageScan(`${ORIGIN}/cart`, 'cart', [], [
        incompleteRule('color-contrast', 'serious', ['#c', '#d']),
        incompleteRule('th-has-data-cells', 'critical', ['#t']),
      ]),
    ];
    const items = aggregateNeedsReview(scans);
    expect(items.map((i) => i.ruleId)).toEqual(['th-has-data-cells', 'color-contrast']);
    const contrast = items[1];
    expect(contrast?.count).toBe(6);
    expect(contrast?.templates).toEqual(['product', 'cart']);
    expect(contrast?.samples).toHaveLength(MAX_NEEDS_REVIEW_SAMPLES);
    expect(contrast?.samples.map((s) => `${s.url}|${s.selector}`)).toEqual([`${ORIGIN}/p/1|#a`, `${ORIGIN}/p/1|#b`, `${ORIGIN}/cart|#c`]);
    expect(contrast?.titleTr).toBe('Yetersiz renk kontrastı');
    expect(items[0]?.descriptionTr.length).toBeGreaterThan(20);
  });

  it('rapora, özete, markdowna ve API gövdesine girer; ihlal ve skor etkilenmez', () => {
    const base = [pageScan(`${ORIGIN}/`, 'other', [violation('image-alt', 'critical')])];
    const withReview = [
      pageScan(`${ORIGIN}/`, 'other', [violation('image-alt', 'critical')], [incompleteRule('duplicate-id-aria', 'critical', ['.beden'])]),
    ];
    const r = report(withReview);
    expect(r.score).toBe(report(base).score);
    expect(r.findings.map((f) => f.ruleId)).toEqual(['image-alt']);
    expect(r.needsReview).toHaveLength(1);
    expect(r.summary.needsReviewCount).toBe(1);
    expect(r.pages[0]?.incompleteRules).toBe(1);
    const md = renderMarkdown(r);
    expect(md).toContain('## İncelenmeli: 1 kural');
    expect(md).toContain('## En iyi uygulama bulguları: 0 kural');
    const payload = completedPayload(r);
    expect(payload.truncated).toBe(false);
    expect(payload.needsReview).toEqual(r.needsReview);
    expect(payload.report.findings[0]?.category).toBe('wcag');
    const wire = JSON.parse(JSON.stringify(payload)) as { needsReview: unknown[] };
    expect(wire.needsReview[0]).toMatchObject({ ruleId: 'duplicate-id-aria', count: 1, samples: [{ url: `${ORIGIN}/`, selector: '.beden' }] });
  });

  it('boyut sınırında önce needsReview örnekleri kırpılır, sayfalar sonra', () => {
    const r = report([
      pageScan(`${ORIGIN}/`, 'other', [violation('image-alt', 'critical')], [incompleteRule('color-contrast', 'serious', ['#n0', '#n1', '#n2'])]),
    ]);
    const inflateReview = (src: Report, html: string): Report => ({
      ...src,
      needsReview: src.needsReview.map((n) => ({ ...n, samples: n.samples.map((s) => ({ ...s, html })) })),
    });

    // 1) Yalnız needsReview örnekleri sınırı aşıyor: örnekler atılır, sayfalar ve sayı kalır.
    const step1 = completedPayload(inflateReview(r, 'y'.repeat(MAX_RESULT_BYTES)));
    expect(step1.truncated).toBe(true);
    expect(step1.needsReview[0]?.samples).toEqual([]);
    expect(step1.needsReview[0]?.count).toBe(3);
    expect(step1.report.needsReview[0]?.samples).toEqual([]);
    expect(step1.report.pages).toHaveLength(1);

    // 2) Sayfalar da sınırı aşıyor: sayfalar çıkarılır, needsReview kuralları (örneksiz) kalır.
    const hugePages: Report = { ...inflateReview(r, 'y'.repeat(500)), pages: r.pages.map((p) => ({ ...p, title: 'z'.repeat(MAX_RESULT_BYTES) })) };
    const step2 = completedPayload(hugePages);
    expect(step2.truncated).toBe(true);
    expect(step2.report.pages).toHaveLength(0);
    expect(step2.needsReview.map((n) => n.ruleId)).toEqual(['color-contrast']);
    expect(step2.needsReview[0]?.samples).toEqual([]);
  });
});

describe('Türkçe metin tablosu', () => {
  it.each([
    'region',
    'landmark-one-main',
    'page-has-heading-one',
    'heading-order',
    'empty-heading',
    'skip-link',
    'tabindex',
    'landmark-unique',
    'scrollable-region-focusable',
  ])('%s için başlık ve açıklama var', (ruleId) => {
    const text = RULE_TEXT_TR[ruleId];
    expect(text?.title.length).toBeGreaterThan(5);
    expect(text?.description.length).toBeGreaterThan(20);
  });
});
