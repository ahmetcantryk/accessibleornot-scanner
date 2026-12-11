import { appendFile, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { ApiError, ClaimedJobSchema, createApiClient, failedPayload, type ClaimedJob, type RunnerApi } from './api-client.js';
import { loadLedger, saveLedger } from './host-ledger.js';
import { errorMessage, log } from './log.js';
import { DEFAULT_LIMITS, runRunner, type RunnerResult } from './runner-core.js';
import { scanEngines } from './engines.js';
import { envLimits, ScanModeSchema, type EnvLimits, type ScanMode } from './scan-limits.js';

/**
 * Tarama runner'ı (ADR-0003 §5.4, Faz 1: GitHub Actions).
 *   pnpm runner                 -> iş çek, tara, sonucu gönder; en fazla N iş, toplam süre sınırı
 *   pnpm runner --claim-only    -> yalnız bir iş al ve diske yaz (Playwright kurulmadan "iş var mı?" adımı)
 *   pnpm runner --fail-pending  -> diskte bekleyen alınmış iş varsa API'ye failed bildir (kurulum hatası)
 *   pnpm runner --mode quick    -> işlerin modunu yok say, hepsini hızlı (ya da full) tara; varsayılan: işin modu
 * Ortam: API_BASE, RUNNER_TOKEN, (ops.) RUNNER_MAX_JOBS, RUNNER_TIME_LIMIT_MIN, RUNNER_STATE_DIR, RUNNER_REPORT_DIR,
 *        RUNNER_MODE (job|quick|full; --mode önceliklidir), SCAN_MAX_MS (varsayılan 360000), SCAN_MAX_PAGES (varsayılan 20),
 *        SCAN_METRICS_MAX_MS (varsayılan 120000; tam modda axe'den sonra Lighthouse için ayrı bütçe, 0 = kapalı),
 *        SCAN_ENGINES (varsayılan axe,ibm; axe zorunlu; IBM ikinci motor, skor dışı; geçersizse çıkış 1).
 */

const EXIT = { ok: 0, config: 1, failed: 3 } as const;

const isLoopback = (u: string): boolean => URL.canParse(u) && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname);

const EnvSchema = z.object({
  API_BASE: z
    .url({ protocol: /^https?$/ })
    .refine((u) => u.startsWith('https://') || isLoopback(u), 'API_BASE https olmalı (yalnız yerel test için http).'),
  RUNNER_TOKEN: z.string().min(16, 'RUNNER_TOKEN en az 16 karakter olmalı.'),
  RUNNER_MAX_JOBS: z.coerce.number().int().min(1).max(20).default(DEFAULT_LIMITS.maxJobs),
  RUNNER_TIME_LIMIT_MIN: z.coerce.number().min(1).max(45).default(DEFAULT_LIMITS.timeLimitMs / 60_000),
  RUNNER_STATE_DIR: z.string().min(1).default('.runner-state'),
  RUNNER_REPORT_DIR: z.string().optional(),
  GITHUB_OUTPUT: z.string().optional(),
  RUNNER_MODE: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['job', 'quick', 'full']).default('job')),
});

/** 'job' -> işin kendi modu (override yok). */
const modeOverride = (value: 'job' | ScanMode): ScanMode | null => (value === 'job' ? null : value);
type Env = z.infer<typeof EnvSchema>;

const claimedFile = (env: Env): string => path.resolve(env.RUNNER_STATE_DIR, 'claimed.json');
const ledgerFile = (env: Env): string => path.resolve(env.RUNNER_STATE_DIR, 'hosts.json');

async function setOutput(env: Env, key: string, value: string): Promise<void> {
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `${key}=${value}\n`, 'utf8');
}

async function readClaimed(env: Env): Promise<ClaimedJob | null> {
  try {
    const parsed = ClaimedJobSchema.safeParse(JSON.parse(await readFile(claimedFile(env), 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function claimOnly(env: Env, api: RunnerApi): Promise<number> {
  let job: ClaimedJob | null;
  try {
    job = await api.claim();
  } catch (err) {
    // Geçici API hatası saatlik cron'da kendiliğinden düzelir; kalıcı hata (401, sözleşme) kırmızı bitmeli.
    await setOutput(env, 'has_job', 'false');
    const retryable = err instanceof ApiError && err.retryable;
    (retryable ? log.warn : log.error)(`[runner] claim başarısız: ${errorMessage(err)}`);
    return retryable ? EXIT.ok : EXIT.failed;
  }
  await setOutput(env, 'has_job', job ? 'true' : 'false');
  if (!job) {
    log.info('[runner] kuyruk boş; çıkılıyor.');
    return EXIT.ok;
  }
  await mkdir(path.dirname(claimedFile(env)), { recursive: true });
  await writeFile(claimedFile(env), JSON.stringify(job), 'utf8');
  log.info(`[runner] iş alındı: ${job.id} (${job.host})`);
  return EXIT.ok;
}

async function failPending(env: Env, api: RunnerApi, reason: string): Promise<number> {
  const job = await readClaimed(env);
  if (!job) return EXIT.ok;
  await api.submitResult(job.id, failedPayload(reason));
  await rm(claimedFile(env), { force: true });
  log.warn(`[runner] bekleyen iş failed bildirildi: ${job.id}`);
  return EXIT.ok;
}

function logResult(result: RunnerResult): void {
  const line = { stopReason: result.stopReason, jobs: result.jobs, deliveryFailed: result.deliveryFailed, fatal: result.fatal };
  process.stdout.write(`${JSON.stringify(line)}\n`);
  log.info(`[runner] bitti: ${result.jobs.length} iş, durma nedeni ${result.stopReason}`);
}

async function runLoop(env: Env, api: RunnerApi, scanLimits: EnvLimits, override: ScanMode | null): Promise<number> {
  const preclaimed = await readClaimed(env);
  // Playwright yalnız iş varken yüklenir: kuyruk boşsa tarayıcı modülü hiç açılmaz.
  const { scanSite } = await import('./scan-site.js');
  const result = await runRunner({
    api,
    scanSite,
    limits: { ...DEFAULT_LIMITS, maxJobs: env.RUNNER_MAX_JOBS, timeLimitMs: env.RUNNER_TIME_LIMIT_MIN * 60_000 },
    ledger: await loadLedger(ledgerFile(env), new Date()),
    persistLedger: (l) => saveLedger(ledgerFile(env), l),
    preclaimed,
    reportDir: env.RUNNER_REPORT_DIR ? path.resolve(env.RUNNER_REPORT_DIR) : null,
    scanLimits,
    modeOverride: override,
  });
  // Alınmış iş işlendi (sonuç gönderildi ya da gönderilemedi); --fail-pending artık onu bildirmemeli.
  await rm(claimedFile(env), { force: true });
  logResult(result);
  await setOutput(env, 'jobs_processed', String(result.jobs.length));
  return result.deliveryFailed || result.fatal ? EXIT.failed : EXIT.ok;
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { 'claim-only': { type: 'boolean' }, 'fail-pending': { type: 'string' }, mode: { type: 'string' } },
  });
  const cliMode = values.mode === undefined ? null : ScanModeSchema.safeParse(values.mode);
  if (cliMode && !cliMode.success) {
    log.error(`Geçersiz --mode: ${values.mode} (quick | full)`);
    return EXIT.config;
  }
  const env = EnvSchema.safeParse(process.env);
  if (!env.success) {
    log.error(`Runner yapılandırması eksik/geçersiz: ${env.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return EXIT.config;
  }
  let scanLimits: EnvLimits;
  try {
    scanLimits = envLimits();
    // SCAN_ENGINES geçersizse her işte değil, başlangıçta yapılandırma hatası.
    log.info(`[runner] motorlar: ${scanEngines().join(' + ')}`);
  } catch (err) {
    log.error(errorMessage(err));
    return EXIT.config;
  }
  const override = cliMode?.data ?? modeOverride(env.data.RUNNER_MODE);
  const api = createApiClient({ baseUrl: env.data.API_BASE, token: env.data.RUNNER_TOKEN });
  if (values['claim-only']) return claimOnly(env.data, api);
  if (values['fail-pending'] !== undefined) return failPending(env.data, api, values['fail-pending'] || 'Runner kurulumu başarısız');
  if (override) log.info(`[runner] mod zorlandı: ${override} (işlerin modu yok sayılıyor)`);
  return runLoop(env.data, api, scanLimits, override);
}

try {
  process.exitCode = await main();
} catch (err) {
  log.error(`Runner beklenmedik şekilde durdu: ${err instanceof Error ? (err.stack ?? err.message) : errorMessage(err)}`);
  process.exitCode = EXIT.failed;
}
// Süre aşımında arka planda kalan tarayıcı süreçlerini beklemeden çık.
process.exit();
