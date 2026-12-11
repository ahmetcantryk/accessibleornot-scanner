import { describe, expect, it } from 'vitest';
import { completedPayload } from '../src/api-client.js';
import { mergeEngineFindings, normalizeXPath, type AxeViolationWithPaths } from '../src/engine-merge.js';
import { DEFAULT_ENGINES, ENGINE_RUNS_NOT_RUN, scanEngines } from '../src/engines.js';
import type { IbmIssue } from '../src/ibm.js';
import { MISSING_TEXT_IBM } from '../src/ibm-missing-text.js';
import { buildIbmMetadata, ibmMetadata, ibmReportRuleId, ibmWcagRuleIds, wcagCriteriaForIbm } from '../src/ibm-rules.js';
import { aggregateFindings, pageScore } from '../src/priority.js';
import { buildReport, renderMarkdown } from '../src/report.js';
import { findingTextTr, IBM_TITLE_SUFFIX } from '../src/rule-text-tr.js';
import { scanProfile } from '../src/scan-limits.js';
import type { PageScan, RuleViolation } from '../src/types.js';
import { fakeDiscovery, pageScan, violation } from './fixtures.js';

const ORIGIN = 'https://magaza.com';
/** API kural kimliği deseni (api/src/schemas/scan-result.ts ruleIdSchema). */
const API_RULE_ID = /^[a-z0-9-]{1,100}$/;

/** Gerçek IBM verisinden bağımsız, küçük ve kararlı meta veri (birleştirme testleri için). */
const META = buildIbmMetadata(
  [
    {
      id: 'WCAG_2_2',
      checkpoints: [
        { num: '1.1.1', wcagLevel: 'A', rules: [{ id: 'img_alt_valid', level: 'VIOLATION', toolkitLevel: '1' }, { id: 'img_alt_null', reasonCodes: ['fail_decorative'], level: 'VIOLATION', toolkitLevel: '1' }] },
        { num: '1.3.1', wcagLevel: 'A', rules: [{ id: 'form_label_unique', level: 'VIOLATION', toolkitLevel: '2' }, { id: 'aria_content_in_landmark', level: 'RECOMMENDATION', toolkitLevel: '3' }] },
        { num: '4.1.2', wcagLevel: 'A', rules: [{ id: 'input_label_exists', level: 'VIOLATION', toolkitLevel: '1' }, { id: 'aria_role_valid', level: 'VIOLATION', toolkitLevel: '1' }] },
        { num: 'HTML', wcagLevel: 'A', rules: [{ id: 'element_id_unique', level: 'VIOLATION', toolkitLevel: '3' }] },
      ],
    },
  ],
  { input_label_exists: { group: 'Each form control must have an associated label' }, form_label_unique: { group: 'Form controls should have exactly one label' } },
  { input_label_exists: { group: '/en-US/input_label_exists.html' } },
);

const ibmIssue = (ruleId: string, xpath: string, reasonId = 'Fail_1', selector = xpath): IbmIssue => ({ ruleId, reasonId, xpath, selector, snippet: `<x ${ruleId}>`, message: `${ruleId} message` });

const axeWith = (ruleId: string, wcag: string[], xpaths: (string | null)[]): AxeViolationWithPaths => ({
  violation: { ...violation(ruleId, 'critical', wcag, xpaths.length) },
  xpaths,
});

describe('SCAN_ENGINES', () => {
  it('varsayılan axe + ibm; liste normalize edilir, sıra sabit', () => {
    expect(scanEngines({})).toEqual(['axe', 'ibm']);
    expect(scanEngines({ SCAN_ENGINES: '  ' })).toEqual(DEFAULT_ENGINES);
    expect(scanEngines({ SCAN_ENGINES: 'axe' })).toEqual(['axe']);
    expect(scanEngines({ SCAN_ENGINES: ' IBM , axe,axe' })).toEqual(['axe', 'ibm']);
  });

  it('axe zorunlu; bilinmeyen motor açık hata verir', () => {
    expect(() => scanEngines({ SCAN_ENGINES: 'ibm' })).toThrow(/axe zorunlu/);
    expect(() => scanEngines({ SCAN_ENGINES: 'axe,alfa' })).toThrow(/SCAN_ENGINES geçersiz/);
  });

  it('hızlı ve tam mod profili motor listesini taşır', () => {
    const limits = { SCAN_MAX_MS: 360_000, SCAN_MAX_PAGES: 20, SCAN_METRICS_MAX_MS: 120_000 };
    expect(scanProfile('quick', limits, ['axe', 'ibm']).engines).toEqual(['axe', 'ibm']);
    expect(scanProfile('full', limits, ['axe']).engines).toEqual(['axe']);
  });
});

describe('IBM kural -> WCAG eşlemesi (gerçek meta veri)', () => {
  const meta = ibmMetadata();

  it('IBM WCAG_2_2 kümesindeki VIOLATION bağlarından ölçüt çıkar', () => {
    expect(wcagCriteriaForIbm(meta, 'img_alt_valid', 'fail_no_alt')).toEqual(['1.1.1']);
    expect(wcagCriteriaForIbm(meta, 'input_label_exists', 'Fail_1')).toEqual(['4.1.2']);
    expect(wcagCriteriaForIbm(meta, 'text_contrast_sufficient', 'Fail_1')).toEqual(['1.4.3']);
    expect(wcagCriteriaForIbm(meta, 'html_lang_exists', 'Fail_1')).toEqual(['3.1.1']);
  });

  it('reasonCodes ile sınırlı bağ yalnız o nedende geçerli; RECOMMENDATION ve WCAG dışı kurallar ölçütsüz', () => {
    expect(wcagCriteriaForIbm(meta, 'img_alt_null', 'fail_decorative')).toEqual(['1.1.1']);
    expect(wcagCriteriaForIbm(meta, 'img_alt_null', 'potential_aria_override')).toEqual([]);
    expect(wcagCriteriaForIbm(meta, 'aria_content_in_landmark', 'Fail_1')).toEqual([]);
    expect(wcagCriteriaForIbm(meta, 'element_id_unique', 'Fail_1')).toEqual([]);
    expect(wcagCriteriaForIbm(meta, 'yok_boyle_kural', 'Fail_1')).toEqual([]);
  });

  it('rapor kimliği API desenine uyar ve kurallar arasında çakışmaz', () => {
    expect(ibmReportRuleId('WCAG20_Html_HasLang')).toBe('ibm-wcag20-html-haslang');
    expect(ibmReportRuleId('input_label_exists')).toBe('ibm-input-label-exists');
    const ids = [...meta.bindings.keys()].map(ibmReportRuleId);
    expect(ids.every((id) => API_RULE_ID.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('MISSING_TEXT_IBM: Türkçe metni olmayan, WCAG ihlali üretebilen IBM kuralları', () => {
    const all = ibmWcagRuleIds(meta);
    expect(all.length).toBeGreaterThan(50);
    expect(MISSING_TEXT_IBM.length).toBeGreaterThan(0);
    expect(MISSING_TEXT_IBM.every((id) => all.includes(id))).toBe(true);
  });
});

describe('XPath normalizasyonu', () => {
  it('küçük harf, eksik [1], boşluk ve sondaki / atılır', () => {
    expect(normalizeXPath('/HTML/Body[1]/div ')).toBe('/html[1]/body[1]/div[1]');
    expect(normalizeXPath('/html[1]/body[1]/main[1]/div[2]/')).toBe('/html[1]/body[1]/main[1]/div[2]');
  });
});

describe('motor birleştirme ve tekilleştirme', () => {
  const button = '/html[1]/body[1]/div[1]/button[1]';
  const img = '/html[1]/body[1]/img[1]';

  it('aynı öğe + aynı ölçüt: axe bulgusu 2 motorla doğrulanır, IBM ayrı bulgu üretmez', () => {
    const { violations, stats } = mergeEngineFindings([axeWith('button-name', ['4.1.2'], [button, null])], [ibmIssue('input_label_exists', '/HTML/BODY/DIV/BUTTON')], META);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ ruleId: 'button-name', engines: ['axe', 'ibm'], confirmedBy: 2, confirmedNodes: 1, scoreEligible: true });
    expect(stats).toMatchObject({ ibmIssues: 1, confirmed: 1, ibmOnlyNodes: 0, nonWcag: 0 });
  });

  it('aynı öğe, farklı ölçüt: IBM\'e özgü bulgu (skor dışı, category wcag)', () => {
    const { violations } = mergeEngineFindings([axeWith('button-name', ['4.1.2'], [button])], [ibmIssue('form_label_unique', button)], META);
    const ibm = violations.find((v) => v.engines.includes('ibm') && !v.engines.includes('axe'));
    expect(violations[0]).toMatchObject({ engines: ['axe'], confirmedBy: 1 });
    expect(ibm).toMatchObject({
      ruleId: 'ibm-form-label-unique',
      engineRuleId: 'form_label_unique',
      engines: ['ibm'],
      confirmedBy: 1,
      category: 'wcag',
      scoreEligible: false,
      wcag: ['1.3.1'],
      impact: 'moderate',
      nodeCount: 1,
      help: 'Form controls should have exactly one label',
    });
  });

  it('IBM\'e özgü: aynı öğe + ölçüt anahtarı ikinci kez yazılmaz; aynı kuralın aynı öğesi bir kez sayılır', () => {
    const { violations, stats } = mergeEngineFindings(
      [],
      [ibmIssue('input_label_exists', button), ibmIssue('aria_role_valid', button), ibmIssue('input_label_exists', button, 'Fail_2'), ibmIssue('input_label_exists', '/html/body/div/button[2]')],
      META,
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ ruleId: 'ibm-input-label-exists', nodeCount: 2, helpUrl: 'https://able.ibm.com/rules/archives/latest/doc/en-US/input_label_exists.html' });
    expect(stats).toMatchObject({ duplicates: 2, ibmOnlyNodes: 2 });
  });

  it('WCAG ölçütüne bağlanmayan IBM sonucu (RECOMMENDATION, HTML, neden uyuşmazlığı) alınmaz', () => {
    const { violations, stats } = mergeEngineFindings(
      [],
      [ibmIssue('aria_content_in_landmark', img), ibmIssue('element_id_unique', img), ibmIssue('img_alt_null', img, 'potential_aria_override'), ibmIssue('img_alt_null', img, 'fail_decorative')],
      META,
    );
    expect(stats.nonWcag).toBe(3);
    expect(violations.map((v) => v.ruleId)).toEqual(['ibm-img-alt-null']);
  });

  it('eşdeğer kural çifti: üst/alt öğe + ortak ölçüt doğrulama sayılır; tablo dışı çiftte üst öğe yetmez', () => {
    const table = '/html[1]/body[1]/main[1]/table[1]';
    const td = `${table}/tbody[1]/tr[1]/td[2]`;
    const meta = buildIbmMetadata(
      [{ id: 'WCAG_2_2', checkpoints: [{ num: '1.3.1', wcagLevel: 'A', rules: [{ id: 'table_headers_ref_valid', level: 'VIOLATION', toolkitLevel: '1' }, { id: 'form_label_unique', level: 'VIOLATION', toolkitLevel: '2' }] }] }],
      {},
      {},
    );
    const merged = mergeEngineFindings([axeWith('td-headers-attr', ['1.3.1'], [table])], [ibmIssue('table_headers_ref_valid', td)], meta);
    expect(merged.violations).toHaveLength(1);
    expect(merged.violations[0]).toMatchObject({ ruleId: 'td-headers-attr', engines: ['axe', 'ibm'], confirmedNodes: 1 });
    const notPair = mergeEngineFindings([axeWith('list', ['1.3.1'], [table])], [ibmIssue('form_label_unique', td)], meta);
    expect(notPair.violations.map((v) => v.ruleId)).toEqual(['list', 'ibm-form-label-unique']);
  });

  it('best-practice axe kuralı (ölçütsüz) IBM ile eşleşmez; çözülemeyen axe düğümü eşleşmez', () => {
    const { violations } = mergeEngineFindings(
      [axeWith('region', [], [img]), axeWith('image-alt', ['1.1.1'], [null])],
      [ibmIssue('img_alt_valid', img, 'fail_no_alt')],
      META,
    );
    expect(violations.filter((v) => v.engines.length === 2)).toHaveLength(0);
    expect(violations.map((v) => v.ruleId)).toEqual(['region', 'image-alt', 'ibm-img-alt-valid']);
  });
});

describe('skora giriş (scoreEligible) ve rapor', () => {
  const ibmOnly = (): RuleViolation => ({
    ...violation('ibm-form-label-unique', 'serious', ['1.3.1'], 3),
    engineRuleId: 'form_label_unique',
    engines: ['ibm'],
    scoreEligible: false,
    help: 'Form controls should have exactly one label',
  });
  const confirmed = (): RuleViolation => ({ ...violation('button-name', 'critical', ['4.1.2'], 2), engines: ['axe', 'ibm'], confirmedBy: 2, confirmedNodes: 2 });
  const scans = (): PageScan[] => [
    { ...pageScan(`${ORIGIN}/`, 'other', [confirmed(), ibmOnly()]), engineRuns: { axeMs: 300, ibm: { status: 'ok', durationMs: 200, issues: 9, nonWcag: 2, confirmed: 2, ibmOnlyNodes: 3, error: null } } },
    { ...pageScan(`${ORIGIN}/sepet`, 'cart', [violation('image-alt', 'critical'), ibmOnly()]), engineRuns: { axeMs: 100, ibm: { status: 'timeout', durationMs: 10_000, issues: 0, nonWcag: 0, confirmed: 0, ibmOnlyNodes: 0, error: null } } },
    { ...pageScan(`${ORIGIN}/urun`, 'product', []), engineRuns: ENGINE_RUNS_NOT_RUN },
  ];

  it('IBM\'e özgü ihlal sayfa skorunu değiştirmez', () => {
    const withIbm = pageScan(`${ORIGIN}/`, 'other', [confirmed(), ibmOnly()]);
    const without = pageScan(`${ORIGIN}/`, 'other', [confirmed()]);
    expect(pageScore(withIbm)).toBe(pageScore(without));
  });

  it('bulgu birleştirmesi motor alanlarını taşır; IBM metni yoksa İngilizce mesaj + (IBM), açıklama boş', () => {
    const findings = aggregateFindings(scans());
    const ibm = findings.find((f) => f.ruleId === 'ibm-form-label-unique');
    expect(ibm).toMatchObject({ engines: ['ibm'], confirmedBy: 1, scoreEligible: false, category: 'wcag', pages: [`${ORIGIN}/`, `${ORIGIN}/sepet`], nodeCount: 6 });
    expect(ibm?.titleTr).toBe(`Form controls should have exactly one label${IBM_TITLE_SUFFIX}`);
    expect(ibm?.descriptionTr).toBe('');
    const btn = findings.find((f) => f.ruleId === 'button-name');
    expect(btn).toMatchObject({ engines: ['axe', 'ibm'], confirmedBy: 2, confirmedNodes: 2, scoreEligible: true });
    expect(btn?.titleTr).toBe(findingTextTr({ ruleId: 'button-name', engineRuleId: 'button-name', engines: ['axe'], help: '' }).title);
  });

  it('özet: IBM\'e özgü bulgu ayrı sayılır, totalFindings ve topFindings yalnız skora girenler', () => {
    const report = buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans: scans(), requestsMade: 3 });
    expect(report.summary).toMatchObject({ totalFindings: 2, ibmOnlyCount: 1, confirmedCount: 1, bestPracticeCount: 0 });
    expect(report.summary.topFindings.map((f) => f.ruleId)).not.toContain('ibm-form-label-unique');
    expect(report.templates.find((t) => t.template === 'other')).toMatchObject({ violationRules: 1 });
    expect(report.engines.ibm).toMatchObject({ pagesRun: 1, pagesFailed: 1, durationMs: 10_200, avgMsPerPage: 5_100, confirmed: 2, ibmOnlyNodes: 3, missingTextTr: ['form_label_unique'] });
    expect(report.engines.axe).toMatchObject({ durationMs: 400, avgMsPerPage: 133 });
    expect(report.tool.engines.axe).toMatch(/^4\.14\./);
    expect(report.tool.engines.ibm).toMatch(/^4\.0\./);
    const md = renderMarkdown(report);
    expect(md).toContain('## Ek bulgular (ikinci motor: IBM Equal Access');
    expect(md).toContain('2 motor (2 öğe)');
  });

  it('sonuç gövdesi: findings[].engines/scoreEligible, summary.ibmOnlyCount, sayfa bulgularında motor; kimlikler API desenine uyar', () => {
    const report = buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans: scans(), requestsMade: 3, run: { mode: 'quick', engines: ['axe', 'ibm'], limits: { maxMs: 60_000, metricsMaxMs: 0, maxPages: 3, viewports: ['desktop'], timeLimitHit: false, pageLimitHit: false, candidatesBeforeCap: 3, notScannedDueToTime: 0 } } });
    const wire = JSON.parse(JSON.stringify(completedPayload(report))) as ReturnType<typeof completedPayload>;
    expect(wire.summary.ibmOnlyCount).toBe(1);
    expect(wire.report.findings.every((f) => Array.isArray(f.engines) && typeof f.scoreEligible === 'boolean')).toBe(true);
    expect(wire.report.findings.every((f) => API_RULE_ID.test(f.ruleId))).toBe(true);
    expect(wire.report.pages[0]?.findings.find((f) => f.ruleId === 'ibm-form-label-unique')).toMatchObject({ engines: ['ibm'], scoreEligible: false });
  });

  it('IBM kapalıysa rapor sürümünde ibm null', () => {
    const report = buildReport({ target: ORIGIN, startedAt: new Date('2026-10-08T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans: [pageScan(`${ORIGIN}/`, 'other', [])], requestsMade: 1, run: { mode: 'full', engines: ['axe'], limits: { maxMs: 1, metricsMaxMs: 0, maxPages: 1, viewports: ['desktop'], timeLimitHit: false, pageLimitHit: false, candidatesBeforeCap: 1, notScannedDueToTime: 0 } } });
    expect(report.tool.engines.ibm).toBeNull();
    expect(renderMarkdown(report)).not.toContain('Ek bulgular');
  });
});
