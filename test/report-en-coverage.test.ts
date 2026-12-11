import { describe, expect, it } from 'vitest';
import { completedPayload } from '../src/api-client.js';
import { mergeEngineFindings, ruleTextEn, type AxeViolationWithPaths } from '../src/engine-merge.js';
import type { IbmIssue } from '../src/ibm.js';
import { buildIbmMetadata } from '../src/ibm-rules.js';
import { aggregateFindings } from '../src/priority.js';
import { buildReport } from '../src/report.js';
import type { RuleViolation } from '../src/types.js';
import { fakeDiscovery, pageScan, violation } from './fixtures.js';

// EN rapor eki (2026-10-08): findings[].titleEn/descriptionEn; kapsam eki: report.coverage.

const ORIGIN = 'https://magaza.com';
const BUTTON = '/html[1]/body[1]/button[1]';
const GROUP = 'Each form control must have an associated label';

const META = buildIbmMetadata(
  [{ id: 'WCAG_2_2', checkpoints: [{ num: '4.1.2', wcagLevel: 'A', rules: [{ id: 'input_label_exists', level: 'VIOLATION', toolkitLevel: '1' }] }] }],
  { input_label_exists: { group: GROUP } },
  {},
);

const ibmIssue = (xpath: string, message: string): IbmIssue => ({ ruleId: 'input_label_exists', reasonId: 'Fail_1', xpath, selector: xpath, snippet: '<input>', message });

const axeButton = (): AxeViolationWithPaths => ({
  violation: { ...violation('button-name', 'critical', ['4.1.2'], 1), help: 'Buttons must have discernible text', description: 'Ensure buttons have discernible text' },
  xpaths: [BUTTON],
});

describe('İngilizce bulgu metni (titleEn/descriptionEn)', () => {
  it('axe bulgusu: help -> titleEn, description -> descriptionEn', () => {
    const v: RuleViolation = { ...violation('image-alt', 'critical'), help: 'Images must have alternative text', description: 'Ensure <img> elements have alternative text' };
    const [f] = aggregateFindings([pageScan(`${ORIGIN}/`, 'other', [v])]);
    expect(f).toMatchObject({ titleEn: 'Images must have alternative text', descriptionEn: 'Ensure <img> elements have alternative text' });
  });

  it('IBM\'e özgü: başlık IBM kural mesajı, açıklama ilk sonucun somut mesajı (başlıkla aynıysa boş)', () => {
    const own = mergeEngineFindings([], [ibmIssue(BUTTON, 'Form control element <input> has no associated label')], META).violations[0];
    expect(own).toMatchObject({ ruleId: 'ibm-input-label-exists', help: GROUP, description: 'Form control element <input> has no associated label' });
    const same = mergeEngineFindings([], [ibmIssue(BUTTON, GROUP)], META).violations[0];
    expect(same?.description).toBe('');
    const [f] = aggregateFindings([pageScan(`${ORIGIN}/`, 'other', [own!])]);
    expect(f).toMatchObject({ titleEn: GROUP, descriptionEn: 'Form control element <input> has no associated label' });
  });

  it('iki motor aynı öğe + ölçütte buluşunca EN metin axe\'ınkidir', () => {
    const { violations } = mergeEngineFindings([axeButton()], [ibmIssue(BUTTON, 'IBM text')], META);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ engines: ['axe', 'ibm'], help: 'Buttons must have discernible text', description: 'Ensure buttons have discernible text' });
    const [f] = aggregateFindings([pageScan(`${ORIGIN}/`, 'other', [...violations])]);
    expect(f).toMatchObject({ titleEn: 'Buttons must have discernible text', descriptionEn: 'Ensure buttons have discernible text' });
  });

  it('ruleTextEn: axe kaydı IBM kaydından önce; boş açıklamalı kayıt dolu varken geçilir; boş listede boş metin', () => {
    const ibm = { engines: ['ibm'] as const, help: 'IBM title', description: 'IBM desc' };
    const axeEmpty = { engines: ['axe'] as const, help: 'axe title', description: '' };
    const axeFull = { engines: ['axe', 'ibm'] as const, help: 'axe title 2', description: 'axe desc' };
    expect(ruleTextEn([ibm, axeFull])).toEqual({ title: 'axe title 2', description: 'axe desc' });
    expect(ruleTextEn([ibm, axeEmpty, axeFull])).toEqual({ title: 'axe title 2', description: 'axe desc' });
    expect(ruleTextEn([axeEmpty])).toEqual({ title: 'axe title', description: '' });
    expect(ruleTextEn([])).toEqual({ title: '', description: '' });
  });
});

describe('report.coverage', () => {
  it('rapor buildCoverage(discovery, scans) taşır ve API gövdesine gider', () => {
    const discovery = { ...fakeDiscovery(ORIGIN), selected: [{ url: `${ORIGIN}/`, template: 'other' as const, source: 'home' as const }, { url: `${ORIGIN}/sepet`, template: 'cart' as const, source: 'link' as const }] };
    const scans = [pageScan(`${ORIGIN}/`, 'other', []), { ...pageScan(`${ORIGIN}/sepet`, 'cart', []), status: 'blocked' as const }];
    const report = buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery, scans, requestsMade: 2 });
    expect(report.coverage).toMatchObject({ siteType: null, discovered: 2, sitemapUrls: 0, selected: 2, scanned: 1, skippedReason: { blocked: 1 } });
    expect(Object.keys(report.coverage.byTemplate).length).toBeGreaterThan(0);
    const body = JSON.parse(JSON.stringify(completedPayload(report))) as { report: { coverage: unknown; findings: { titleEn: string }[] } };
    expect(body.report.coverage).toEqual(report.coverage);
  });
});
