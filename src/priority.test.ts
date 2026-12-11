import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateFindings, pageScore, priorityScore, siteScore, summarizeTemplates } from './priority.js';
import { ENGINE_RUNS_NOT_RUN } from './engines.js';
import type { PageScan, RuleViolation, Template } from './types.js';

const violation = (ruleId: string, impact: RuleViolation['impact'], nodeCount = 1): RuleViolation => ({
  ruleId, engineRuleId: ruleId, engines: ['axe'], confirmedBy: 1, confirmedNodes: 0, scoreEligible: true, impact, category: 'wcag', help: ruleId, description: '', helpUrl: '', wcag: ['1.4.3'], nodeCount, samples: [],
});

const scan = (url: string, template: Template, violations: RuleViolation[], viewport: PageScan['viewport'] = 'desktop'): PageScan => ({
  url, finalUrl: url, title: '', template, viewport, status: 'scanned', httpStatus: 200, error: null,
  consentBanner: 'none', passedRules: 30, passedBestPracticeRules: 0, incompleteRules: 0, violations, incomplete: [], engineRuns: ENGINE_RUNS_NOT_RUN, durationMs: 1,
});

test('öncelik formülü: etki × sayfa × akış', () => {
  assert.equal(priorityScore('critical', 2, false), 8);
  assert.equal(priorityScore('serious', 2, true), 9);
  assert.equal(priorityScore('minor', 1, false), 1);
});

test('bulgular kural bazında birleşir, aynı URL iki görünümde tek sayfa sayılır', () => {
  const findings = aggregateFindings([
    scan('https://x.com/p/1', 'product', [violation('color-contrast', 'serious', 5)]),
    scan('https://x.com/p/1', 'product', [violation('color-contrast', 'serious', 4)], 'mobile'),
    scan('https://x.com/sepet', 'cart', [violation('color-contrast', 'serious', 2), violation('label', 'critical')]),
  ]);
  const contrast = findings.find((f) => f.ruleId === 'color-contrast');
  assert.ok(contrast);
  assert.equal(contrast.pages.length, 2);
  assert.equal(contrast.nodeCount, 11);
  assert.equal(contrast.inFunnel, true);
  assert.equal(contrast.priority, 9); // 3 × 2 × 1.5
  assert.equal(findings[0]?.ruleId, 'color-contrast'); // 9 > label 6
});

test('sayfa ve site skoru', () => {
  assert.equal(pageScore(scan('u', 'product', [])), 100);
  assert.equal(Math.round(pageScore(scan('u', 'product', [violation('a', 'critical'), violation('b', 'serious'), violation('c', 'serious')]))!), 75);
  const templates = summarizeTemplates([scan('a', 'product', []), scan('b', 'cart', [violation('x', 'critical', 1)])]);
  // ürün 100, sepet 100×30/34=88; ağırlıklı (100 + 88×1.5)/2.5 = 92.8 -> 93
  assert.equal(siteScore(templates), 93);
});
