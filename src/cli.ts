import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { CliInputSchema, formatZodError, type CliInput } from './input.js';
import { errorMessage, log } from './log.js';
import { SsrfBlockedError } from './net-guard.js';
import { writeReport } from './report.js';
import { envLimits, homeOnlyEnabled, homeOnlyProfile, ScanModeSchema, scanProfile, type ScanProfile } from './scan-limits.js';
import { scanSite } from './scan-site.js';
import type { ShotFile } from './shot-math.js';

const EXIT = { ok: 0, badInput: 1, notScannable: 2, crash: 3 } as const;

interface ParsedCli {
  readonly input: CliInput;
  readonly profile: ScanProfile;
}

function parseCli(argv: readonly string[]): ParsedCli {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { out: { type: 'string' }, mode: { type: 'string', default: 'full' }, 'home-only': { type: 'boolean', default: false } },
  });
  const mode = ScanModeSchema.parse(values.mode);
  const base = scanProfile(mode, envLimits());
  const profile = values['home-only'] || homeOnlyEnabled() ? homeOnlyProfile(base) : base;
  return { input: CliInputSchema.parse({ url: positionals[0], outDir: values.out }), profile };
}

/** Görüntüler raporun yanına: <host>-<tarih>-shots/<ad>. */
async function writeShots(shots: readonly ShotFile[], reportJson: string): Promise<string | null> {
  if (shots.length === 0) return null;
  const dir = reportJson.replace(/.json$/, '-shots');
  await mkdir(dir, { recursive: true });
  await Promise.all(shots.map((f) => writeFile(path.join(dir, f.name), f.bytes)));
  return dir;
}

async function run({ input, profile }: ParsedCli): Promise<number> {
  const { report, scannable, shots } = await scanSite(input.url, { profile });
  const files = await writeReport(report, path.resolve(input.outDir));
  const shotsDir = await writeShots(shots ?? [], files.json);
  if (shotsDir) log.info(`Görüntüler: ${shotsDir}`);
  log.info(`Skor: ${report.score ?? '-'} / 100 · mod ${report.mode} · ${Math.round(report.durationMs / 1000)} sn · rapor: ${files.md}`);
  const line = { mode: report.mode, durationMs: report.durationMs, score: report.score, scoreCaveat: report.scoreCaveat, limits: report.limits, quality: report.quality, files };
  process.stdout.write(`${JSON.stringify(line)}\n`);
  return scannable ? EXIT.ok : EXIT.notScannable;
}

async function main(): Promise<void> {
  let input: ParsedCli;
  try {
    input = parseCli(process.argv.slice(2).filter((a) => a !== '--'));
  } catch (err) {
    const detail = err instanceof z.ZodError ? formatZodError(err) : errorMessage(err);
    log.error(`Geçersiz girdi: ${detail}\nKullanım: pnpm scan https://ornek.com [--out reports] [--mode quick|full] [--home-only]`);
    process.exitCode = EXIT.badInput;
    return;
  }
  try {
    process.exitCode = await run(input);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      log.error(err.message);
      process.exitCode = EXIT.badInput;
      return;
    }
    log.error(`Tarama beklenmedik şekilde durdu: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    process.exitCode = EXIT.crash;
  }
}

await main();
