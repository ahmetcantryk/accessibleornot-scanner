import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { betterResult, summarize, toCsv } from './aggregate-core.js';
import { parseResearchList } from './research-list.js';
import { failedSiteResult, type SiteResult } from './site-result.js';

/**
 * Tüm parçaların kompakt site JSON'larını toplar -> <out>/summary.csv + summary.json.
 * Listede olup sonucu gelmeyen site (parça işi düştüyse) "crash / missing result" olarak sayılır: kapsama dürüstçe görünsün.
 * Kullanım: tsx research/scripts/aggregate.ts --list research/lists/x.txt --in shards/ --out research/results/x [--run-url URL]
 */

const require = createRequire(import.meta.url);

const readVersion = (pkg: string, field: (p: { version: string; dependencies?: Record<string, string> }) => string | undefined): string | null => {
  try {
    return field(require(`${pkg}/package.json`) as { version: string; dependencies?: Record<string, string> }) ?? null;
  } catch {
    return null;
  }
};

/** Kurulu paket sürümleri (yöntem notu için); Lighthouse'un kendi axe-core bağımlılığı ayrıca. */
const toolVersions = (): Record<string, string | null> => ({
  'axe-core': readVersion('axe-core', (p) => p.version),
  'accessibility-checker-engine': readVersion('accessibility-checker-engine', (p) => p.version),
  lighthouse: readVersion('lighthouse', (p) => p.version),
  'lighthouse axe-core (declared)': readVersion('lighthouse', (p) => p.dependencies?.['axe-core']),
  playwright: readVersion('playwright', (p) => p.version),
  node: process.version,
});

async function listJson(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => path.join(e.parentPath, e.name));
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { list: { type: 'string' }, in: { type: 'string' }, out: { type: 'string' }, 'run-url': { type: 'string', default: '' } } });
  if (!values.list || !values.in || !values.out) throw new Error('--list, --in ve --out gerekli');
  const list = parseResearchList(await readFile(values.list, 'utf8'));
  const byUrl = new Map<string, SiteResult>();
  for (const file of await listJson(values.in)) {
    const r = JSON.parse(await readFile(file, 'utf8')) as SiteResult;
    if (r.schema !== 'aon-research-site/1') continue;
    const prev = byUrl.get(r.inputUrl);
    byUrl.set(r.inputUrl, prev ? betterResult(prev, r) : r);
  }
  const rows = list.urls.map((u) => byUrl.get(u) ?? failedSiteResult(u, 'crash', 'missing result (shard job failed or was cancelled)', null));
  const engines = rows.find((r) => r.engines.axe)?.engines ?? null;
  const summary = {
    schema: 'aon-research-summary/1',
    list: values.list,
    generatedAt: new Date().toISOString(),
    runUrl: values['run-url'] || null,
    pages: list.pages,
    engines,
    toolVersions: toolVersions(),
    stats: summarize(rows),
    sites: rows,
  };
  await mkdir(values.out, { recursive: true });
  await writeFile(path.join(values.out, 'summary.csv'), toCsv(rows), 'utf8');
  await writeFile(path.join(values.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const s = summary.stats;
  process.stdout.write(`${JSON.stringify({ sites: s.sites, byStatus: s.byStatus, lighthouseMeasured: s.lighthouseMeasured, bands: s.lighthouseA11yBands, lh100WithViolations: s.groups.lighthouse100.withAxeWcagViolations })}\n`);
}

await main();
