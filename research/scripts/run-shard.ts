import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import type { Report } from '../../src/report.js';
import { fileKey, parseResearchList, shardOf } from './research-list.js';
import { failedSiteResult, siteResultFromReport, type SiteResult } from './site-result.js';

/**
 * Bir parçadaki URL'leri SIRAYLA tarar (aynı anda tek site, site içinde tarayıcının 1 istek/sn hız sınırı ve robots.txt'i).
 * Her site ayrı süreçte koşar ve sert süre sınırıyla öldürülür. Ham rapor (üçüncü taraf HTML örnekleri içerir)
 * geçici dizine yazılır, kompakt SiteResult'a indirgenir ve hemen silinir; yalnız kompakt JSON --out'a kalır.
 * Kullanım: tsx research/scripts/run-shard.ts --list research/lists/x.txt --shard 0 --shards 20 --mode full --out out/
 */

const ArgsSchema = z.object({
  list: z.string().min(1),
  shard: z.coerce.number().int().min(0),
  shards: z.coerce.number().int().min(1).max(256),
  mode: z.enum(['quick', 'full']),
  out: z.string().min(1),
  siteTimeoutSec: z.coerce.number().int().min(30).max(1800),
});

const CliLineSchema = z.object({ files: z.object({ json: z.string(), md: z.string() }) });
const EXIT_CODES: Readonly<Record<number, string>> = { 1: 'bad-input', 2: 'not-scannable', 3: 'crash' };

interface ChildOutcome {
  readonly code: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderrTail: string;
  readonly durationMs: number;
}

/** CLI'yi ayrı süreç grubunda başlatır; süre aşılırsa tüm grubu (Chromium dahil) öldürür. */
function runCli(url: string, args: readonly string[], timeoutMs: number): Promise<ChildOutcome> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', url, ...args], { detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => {
      process.stderr.write(d);
      stderr = (stderr + d.toString()).slice(-4000);
    });
    const kill = (signal: NodeJS.Signals): void => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        // süreç zaten bitti
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill('SIGTERM');
      setTimeout(() => kill('SIGKILL'), 10_000).unref();
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      kill('SIGKILL'); // artık Chromium süreci kalmasın
      resolve({ code, timedOut, stdout, stderrTail: stderr, durationMs: Date.now() - started });
    });
  });
}

const lastErrorLine = (stderr: string): string | null => stderr.split('\n').filter((l) => / (ERROR|WARN) /.test(l)).at(-1)?.replace(/^\S+\s+(ERROR|WARN)\s+/, '') ?? null;

async function scanOne(url: string, cliArgs: readonly string[], rawDir: string, timeoutMs: number): Promise<SiteResult> {
  const outcome = await runCli(url, [...cliArgs, '--out', rawDir], timeoutMs);
  if (outcome.timedOut) return failedSiteResult(url, 'timeout', `site time limit ${Math.round(timeoutMs / 1000)} s exceeded`, outcome.durationMs);
  const line = outcome.stdout.trim().split('\n').at(-1) ?? '';
  const parsed = CliLineSchema.safeParse((() => { try { return JSON.parse(line); } catch { return null; } })());
  if (!parsed.success) {
    // Çıkış 1: geçersiz girdi ya da SSRF koruması; yalnız CLI'nin "Geçersiz girdi" iletisi varsa girdi hatasıdır.
    const kind = EXIT_CODES[outcome.code ?? 3] === 'bad-input' && outcome.stderrTail.includes('Geçersiz girdi') ? 'bad-input' : 'crash';
    return failedSiteResult(url, kind, lastErrorLine(outcome.stderrTail) ?? `exit ${outcome.code}`, outcome.durationMs);
  }
  try {
    const report = JSON.parse(await readFile(parsed.data.files.json, 'utf8')) as Report;
    return siteResultFromReport(url, report);
  } finally {
    await rm(parsed.data.files.json, { force: true });
    await rm(parsed.data.files.md, { force: true });
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      list: { type: 'string' }, shard: { type: 'string' }, shards: { type: 'string' }, mode: { type: 'string', default: 'full' },
      out: { type: 'string', default: 'research-out' }, 'site-timeout-sec': { type: 'string', default: '240' },
    },
  });
  const args = ArgsSchema.parse({ ...values, siteTimeoutSec: values['site-timeout-sec'] });
  const list = parseResearchList(await readFile(args.list, 'utf8'));
  const urls = shardOf(list.urls, args.shard, args.shards);
  const outDir = path.resolve(args.out);
  const rawDir = path.resolve('.research-raw');
  await mkdir(outDir, { recursive: true });
  const cliArgs = ['--mode', args.mode, ...(list.pages === 'home' ? ['--home-only'] : [])];
  process.stderr.write(`[research] parça ${args.shard + 1}/${args.shards}: ${urls.length} site, mod ${args.mode}, sayfalar ${list.pages}, site sınırı ${args.siteTimeoutSec} sn\n`);
  const tally: Record<string, number> = {};
  for (const [i, url] of urls.entries()) {
    process.stderr.write(`[research] (${i + 1}/${urls.length}) ${url}\n`);
    let result: SiteResult;
    try {
      result = await scanOne(url, cliArgs, rawDir, args.siteTimeoutSec * 1000);
    } catch (err) {
      result = failedSiteResult(url, 'crash', err instanceof Error ? err.message : String(err), null);
    }
    tally[result.status] = (tally[result.status] ?? 0) + 1;
    await writeFile(path.join(outDir, `${fileKey(url)}.json`), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    process.stderr.write(`[research] -> ${result.status}${result.error ? ` (${result.error})` : ''}, LH a11y ${result.lighthouse.accessibility ?? '-'}\n`);
  }
  await rm(rawDir, { recursive: true, force: true });
  process.stderr.write(`[research] bitti: ${JSON.stringify(tally)}\n`);
}

await main();
