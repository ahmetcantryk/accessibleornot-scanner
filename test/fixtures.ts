import { ENGINE_RUNS_NOT_RUN } from '../src/engines.js';
import { buildReport, type Report } from '../src/report.js';
import type { SiteScanResult } from '../src/scan-site.js';
import type { DiscoveryResult, IncompleteRule, PageScan, RuleViolation, Template } from '../src/types.js';

/** WCAG ölçütü verilmeyen ihlal best-practice sayılır (axe'de olduğu gibi). */
export const violation = (ruleId: string, impact: RuleViolation['impact'], wcag: string[] = ['1.1.1'], nodeCount = 2): RuleViolation => ({
  ruleId, engineRuleId: ruleId, engines: ['axe'], confirmedBy: 1, confirmedNodes: 0, scoreEligible: wcag.length > 0,
  impact, category: wcag.length > 0 ? 'wcag' : 'best-practice', help: `${ruleId} help`, description: `${ruleId} description`,
  helpUrl: `https://dequeuniversity.com/rules/axe/4.13/${ruleId}`, wcag, nodeCount, samples: [],
});

export const incompleteRule = (ruleId: string, impact: IncompleteRule['impact'], targets: string[], category: IncompleteRule['category'] = 'wcag'): IncompleteRule => ({
  ruleId, impact, category, help: `${ruleId} help`, nodeCount: targets.length,
  samples: targets.slice(0, 3).map((target) => ({ target, html: `<x id="${target}">` })),
});

export const pageScan = (
  url: string,
  template: Template,
  violations: RuleViolation[],
  incomplete: IncompleteRule[] = [],
  viewport: PageScan['viewport'] = 'desktop',
): PageScan => ({
  url, finalUrl: url, title: 't', template, viewport, status: 'scanned', httpStatus: 200, error: null,
  consentBanner: 'none', passedRules: 30, passedBestPracticeRules: 5, incompleteRules: incomplete.length, violations, incomplete,
  engineRuns: ENGINE_RUNS_NOT_RUN, durationMs: 1,
});

export function fakeDiscovery(origin: string): DiscoveryResult {
  return {
    origin,
    platform: 'shopify',
    robots: { status: 'ok', crawlDelaySec: null, homeAllowed: true },
    homeStatus: 'ok',
    linksFound: 10,
    candidatesByTemplate: { product: 1, category: 1, cart: 1, checkout: 0, account: 0, other: 1 },
    selected: [],
    skippedByRobots: [],
    requestsMade: 5,
    notes: [],
  };
}

export function fakeReport(url: string): Report {
  const origin = new URL(url).origin;
  const scans = [
    pageScan(`${origin}/`, 'other', [violation('color-contrast', 'serious', ['1.4.3'], 12), violation('region', 'moderate', [], 3)]),
    pageScan(`${origin}/products/a`, 'product', [violation('image-alt', 'critical', ['1.1.1']), violation('color-contrast', 'serious', ['1.4.3'])]),
    pageScan(`${origin}/cart`, 'cart', [violation('button-name', 'critical', ['4.1.2']), violation('target-size', 'serious', ['2.5.8'])]),
  ];
  return buildReport({ target: origin, startedAt: new Date('2026-10-07T10:00:00Z'), discovery: fakeDiscovery(origin), scans, requestsMade: 7 });
}

export const fakeScan = async (url: string): Promise<SiteScanResult> => ({ report: fakeReport(url), scannable: true });
