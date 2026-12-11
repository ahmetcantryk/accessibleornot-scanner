import { describe, expect, it } from 'vitest';
import { completedPayload } from '../src/api-client.js';
import {
  checkStatement,
  findStatementLink,
  NOT_CHECKED_STATEMENT,
  type StatementLinkCandidate,
} from '../src/accessibility-statement.js';
import { buildReport, renderMarkdown } from '../src/report.js';
import { ACCESSIBILITY_STATEMENT_TEXT } from '../src/rule-text-tr.js';
import { fakeDiscovery, pageScan, violation } from './fixtures.js';

// EAA Ek V / BFSG §14 + BFSGV: erişilebilirlik beyanı linki. WCAG bulgusu değildir, skoru etkilemez.

const ORIGIN = 'https://shop.example.de';

const link = (href: string, text: string, extra: Partial<StatementLinkCandidate> = {}): StatementLinkCandidate => ({
  href, text, ariaLabel: '', title: '', inFooter: false, ...extra,
});

describe('findStatementLink: çok dilli desenler', () => {
  it.each([
    ['Erklärung zur Barrierefreiheit', '/erklaerung'],
    ['Barrierefreiheitserklärung', '/x'],
    ['Barrierefreiheit', '/x'],
    ['Accessibility statement', '/x'],
    ['Accessibility', '/x'],
    ["Déclaration d’accessibilité", '/x'],
    ['Accessibilité', '/x'],
    ['Toegankelijkheid', '/x'],
    ['Accesibilidad', '/x'],
    ['Accessibilità', '/x'],
    ['ERİŞİLEBİLİRLİK BEYANI', '/x'],
    ['Erişilebilirlik', '/x'],
  ])('"%s" bulunur', (text, path) => {
    const m = findStatementLink([link(`${ORIGIN}/impressum`, 'Impressum'), link(`${ORIGIN}${path}`, text)], ORIGIN);
    expect(m?.url).toBe(`${ORIGIN}${path}`);
  });

  it('metin yoksa href ve aria-label de eşleşir', () => {
    expect(findStatementLink([link(`${ORIGIN}/barrierefreiheit`, '')], ORIGIN)?.url).toBe(`${ORIGIN}/barrierefreiheit`);
    expect(findStatementLink([link(`${ORIGIN}/a11y`, '', { ariaLabel: 'Accessibility statement' })], ORIGIN)?.url).toBe(`${ORIGIN}/a11y`);
  });

  it('ilgisiz linkler, mailto/javascript eşleşmez', () => {
    expect(findStatementLink([link(`${ORIGIN}/datenschutz`, 'Datenschutz'), link('mailto:barrierefreiheit@x.de', 'Barrierefreiheit')], ORIGIN)).toBeNull();
    expect(findStatementLink([link('javascript:void(0)', 'Accessibility')], ORIGIN)).toBeNull();
    expect(findStatementLink([], ORIGIN)).toBeNull();
  });

  it('footer linki tercih edilir; güçlü (beyan) deseni zayıftan önce gelir', () => {
    const header = link(`${ORIGIN}/barrierefrei-header`, 'Barrierefreiheit');
    const footer = link(`${ORIGIN}/barrierefrei-footer`, 'Barrierefreiheit', { inFooter: true });
    expect(findStatementLink([header, footer], ORIGIN)).toMatchObject({ url: `${ORIGIN}/barrierefrei-footer`, inFooter: true });
    const strong = link(`${ORIGIN}/erklaerung`, 'Erklärung zur Barrierefreiheit');
    expect(findStatementLink([footer, strong], ORIGIN)?.url).toBe(`${ORIGIN}/erklaerung`);
  });

  it('göreli href kökene göre çözülür, parça (#) atılır; başka köken işaretlenir', () => {
    expect(findStatementLink([link('/barrierefreiheit#top', 'Barrierefreiheit')], ORIGIN)).toMatchObject({ url: `${ORIGIN}/barrierefreiheit`, sameOrigin: true });
    expect(findStatementLink([link('https://group.example.com/accessibility', 'Accessibility')], ORIGIN)).toMatchObject({ sameOrigin: false });
  });
});

describe('checkStatement: erişilebilirlik doğrulaması', () => {
  const deps = (status: number | Error, allowed = true) => {
    const calls: string[] = [];
    return {
      calls,
      deps: {
        isAllowed: () => allowed,
        fetchStatus: async (url: string) => {
          calls.push(url);
          if (status instanceof Error) throw status;
          return status;
        },
      },
    };
  };

  it('link yoksa missing; istek atılmaz', async () => {
    const d = deps(200);
    const r = await checkStatement(null, d.deps);
    expect(r).toMatchObject({ status: 'missing', url: null, reachability: null, wcag: false, affectsScore: false });
    expect(d.calls).toHaveLength(0);
  });

  it.each([200, 204, 301, 304])('HTTP %i -> pass (reachable)', async (code) => {
    const match = findStatementLink([link(`${ORIGIN}/barrierefreiheit`, 'Barrierefreiheit', { inFooter: true })], ORIGIN);
    const d = deps(code);
    const r = await checkStatement(match, d.deps);
    expect(r).toMatchObject({ status: 'pass', reachability: 'reachable', httpStatus: code, url: `${ORIGIN}/barrierefreiheit`, inFooter: true });
    expect(d.calls).toEqual([`${ORIGIN}/barrierefreiheit`]);
  });

  it.each([404, 500])('HTTP %i -> unreachable', async (code) => {
    const match = findStatementLink([link(`${ORIGIN}/barrierefreiheit`, 'Barrierefreiheit')], ORIGIN);
    expect(await checkStatement(match, deps(code).deps)).toMatchObject({ status: 'unreachable', reachability: 'unreachable', httpStatus: code });
  });

  it('ağ hatası -> unreachable (httpStatus null)', async () => {
    const match = findStatementLink([link(`${ORIGIN}/barrierefreiheit`, 'Barrierefreiheit')], ORIGIN);
    expect(await checkStatement(match, deps(new Error('ECONNRESET')).deps)).toMatchObject({ status: 'unreachable', httpStatus: null });
  });

  it('başka köken ya da robots yasağı: istek atılmaz, pass (doğrulanmadı)', async () => {
    const other = findStatementLink([link('https://group.example.com/accessibility', 'Accessibility')], ORIGIN);
    const d1 = deps(500);
    expect(await checkStatement(other, d1.deps)).toMatchObject({ status: 'pass', reachability: 'not-verified' });
    expect(d1.calls).toHaveLength(0);
    const same = findStatementLink([link(`${ORIGIN}/barrierefreiheit`, 'Barrierefreiheit')], ORIGIN);
    const d2 = deps(500, false);
    expect(await checkStatement(same, d2.deps)).toMatchObject({ status: 'pass', reachability: 'not-verified' });
    expect(d2.calls).toHaveLength(0);
  });

  it('her durumun TR + EN metni var ve EAA/BFSG olarak etiketli', () => {
    for (const status of ['pass', 'missing', 'unreachable', 'not-checked'] as const) {
      const t = ACCESSIBILITY_STATEMENT_TEXT[status];
      expect(t.tr.title.length).toBeGreaterThan(0);
      expect(t.en.title.length).toBeGreaterThan(0);
    }
    expect(NOT_CHECKED_STATEMENT).toMatchObject({ status: 'not-checked', basis: expect.stringContaining('BFSG') });
  });
});

describe('rapor: legal.accessibilityStatement', () => {
  const scans = [pageScan(`${ORIGIN}/`, 'other', [violation('image-alt', 'critical', ['1.1.1'])])];
  const base = { target: ORIGIN, startedAt: new Date('2026-12-01T10:00:00Z'), discovery: fakeDiscovery(ORIGIN), scans, requestsMade: 3 };

  it('skoru etkilemez; varsayılan not-checked; API gövdesine gider', async () => {
    const missing = await checkStatement(null, { isAllowed: () => true, fetchStatus: async () => 200 });
    const without = buildReport(base);
    const withMissing = buildReport({ ...base, legal: { accessibilityStatement: missing } });
    expect(without.legal.accessibilityStatement.status).toBe('not-checked');
    expect(withMissing.legal.accessibilityStatement.status).toBe('missing');
    expect(withMissing.score).toBe(without.score);
    expect(withMissing.findings).toEqual(without.findings);
    const body = JSON.parse(JSON.stringify(completedPayload(withMissing))) as { report: { legal: unknown } };
    expect(body.report.legal).toEqual(withMissing.legal);
  });

  it('markdown: WCAG dışı EAA/BFSG bölümü', async () => {
    const match = findStatementLink([link(`${ORIGIN}/barrierefreiheit`, 'Barrierefreiheit', { inFooter: true })], ORIGIN);
    const pass = await checkStatement(match, { isAllowed: () => true, fetchStatus: async () => 200 });
    const md = renderMarkdown(buildReport({ ...base, legal: { accessibilityStatement: pass } }));
    expect(md).toContain('BFSG');
    expect(md).toContain('skora girmez');
    expect(md).toContain(`${ORIGIN}/barrierefreiheit`);
  });
});
