import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ApiError, completedPayload, failedPayload, type ClaimedJob, type RunnerApi } from './api-client.js';
import { lastScanWithinWindow, recordScan, type Ledger } from './host-ledger.js';
import { formatZodError, TargetUrlSchema } from './input.js';
import { errorMessage, log } from './log.js';
import { createProgressReporter, type ProgressReporter } from './progress.js';
import { DEFAULT_SCAN_MAX_MS, DEFAULT_SCAN_MAX_PAGES, DEFAULT_SCAN_METRICS_MAX_MS, DEFAULT_SCAN_MODE, scanProfile, totalMaxMs, withMaxMs, type EnvLimits, type ScanMode, type ScanProfile } from './scan-limits.js';
import type { ScanSite } from './scan-site.js';
import { withUploadedShots } from './report.js';
import { SHOT_UPLOAD_MAX_MS, uploadShots } from './shot-upload.js';

/** Kuyruktan iş çeken döngü. Tarayıcıya bağımlı değildir (scanSite enjekte edilir) ki sahte sunucuyla test edilebilsin. */

export interface RunnerLimits {
  readonly maxJobs: number;
  /** Çalıştırmanın toplam süre sınırı (ms). */
  readonly timeLimitMs: number;
  /** Kalan süre bunun altındaysa yeni iş alınmaz (bir site taraması ≈ 3 dk). */
  readonly minJobBudgetMs: number;
}

export const DEFAULT_LIMITS: RunnerLimits = { maxJobs: 3, timeLimitMs: 20 * 60_000, minJobBudgetMs: 4 * 60_000 };
export const DEFAULT_SCAN_LIMITS: EnvLimits = { SCAN_MAX_MS: DEFAULT_SCAN_MAX_MS, SCAN_MAX_PAGES: DEFAULT_SCAN_MAX_PAGES, SCAN_METRICS_MAX_MS: DEFAULT_SCAN_METRICS_MAX_MS };
/** Site taraması bittikten sonra sonucu göndermek için runner süresinden ayrılan pay. */
export const RESULT_RESERVE_MS = 30_000;
/** Site sınırını aşan takılmalara karşı (tarayıcı askıda kalırsa) son çare payı; aşılırsa iş timeout + failed. */
export const SITE_GRACE_MS = 45_000;
/** Sonuçtan önce bekleyen ilerleme gönderimleri için en fazla bekleme. */
export const PROGRESS_FLUSH_MAX_MS = 6_000;

export interface RunnerDeps {
  readonly api: RunnerApi;
  readonly scanSite: ScanSite;
  readonly limits: RunnerLimits;
  readonly ledger: Ledger;
  readonly persistLedger: (ledger: Ledger) => Promise<void>;
  /** Önceden (ayrı adımda) alınmış iş; varsa ilk olarak işlenir. */
  readonly preclaimed?: ClaimedJob | null;
  /** Doluysa her raporun JSON'u buraya da yazılır (Actions artifact için). */
  readonly reportDir?: string | null;
  readonly now?: () => number;
  /** SCAN_MAX_MS / SCAN_MAX_PAGES / SCAN_METRICS_MAX_MS (runner.ts başlangıçta doğrular). */
  readonly scanLimits?: EnvLimits;
  /** Doluysa işin modu yok sayılır (elle tetiklemede `--mode` / RUNNER_MODE). */
  readonly modeOverride?: ScanMode | null;
}

export type JobOutcome = 'completed' | 'failed' | 'rejected' | 'daily_limit' | 'timeout';

export interface JobRecord {
  readonly id: string;
  readonly host: string;
  readonly outcome: JobOutcome;
  readonly mode: ScanMode;
  /** Süre sınırı taramayı kesti (kısmi sonuç, skor güvenilmez). */
  readonly partial: boolean;
  readonly score: number | null;
  readonly durationMs: number;
  readonly error: string | null;
}

export type StopReason = 'queue_empty' | 'max_jobs' | 'time_limit' | 'api_error';

export interface RunnerResult {
  readonly jobs: readonly JobRecord[];
  readonly stopReason: StopReason;
  /** Sonuç API'ye iletilemediyse true (çalıştırma kırmızı bitmeli). */
  readonly deliveryFailed: boolean;
  /** API kimlik/sözleşme hatası gibi yeniden denemeyle düzelmeyecek durum (çalıştırma kırmızı bitmeli). */
  readonly fatal: boolean;
  readonly ledger: Ledger;
}

class JobTimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new JobTimeoutError(`Süre sınırı aşıldı (${Math.round(ms / 1000)} sn)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

interface JobContext {
  readonly deps: RunnerDeps;
  readonly ledger: Ledger;
  readonly remainingMs: number;
  readonly now: () => number;
}

interface JobResult {
  readonly record: JobRecord;
  readonly ledger: Ledger;
  readonly delivered: boolean;
}

async function deliver(api: RunnerApi, job: ClaimedJob, payload: Parameters<RunnerApi['submitResult']>[1]): Promise<boolean> {
  try {
    await api.submitResult(job.id, payload);
    return true;
  } catch (err) {
    log.error(`[runner] ${job.id} sonucu API'ye iletilemedi: ${errorMessage(err)}`);
    return false;
  }
}

async function saveLocalReport(dir: string | null | undefined, job: ClaimedJob, report: unknown): Promise<void> {
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${job.id}.json`), JSON.stringify(report, null, 2), 'utf8').catch((err: unknown) =>
    log.warn(`[runner] yerel rapor yazılamadı: ${errorMessage(err)}`),
  );
}

/** Bekleyen ilerleme gönderimlerini sınırlı süre bekler, sonra kapatır (sonuçtan sonra ilerleme gitmesin). */
async function settleProgress(reporter: ProgressReporter): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PROGRESS_FLUSH_MAX_MS);
  });
  await Promise.race([reporter.flush(), cap]).finally(() => clearTimeout(timer));
  reporter.close();
}

/** Plan kotasının süre bütçesi: sabit pay (köken çözümleme + keşif) + sayfa×görünüm başına pay. */
export const PLAN_BASE_MS = 90_000;
export const PLAN_PER_PAGE_VIEW_MS = 15_000;

/** claim yanıtındaki plan kotası (API services/claim-limits.ts); eski API göndermez. */
export type PlanQuota = Pick<ClaimedJob, 'pagesPerScan' | 'viewports'>;

/**
 * Plan kotası -> ortam sınırları: SCAN_MAX_PAGES = min(pagesPerScan × viewports, ortam tavanı),
 * SCAN_MAX_MS = min(ortam, 90 sn + 15 sn × sayfa×görünüm). Kota yoksa ortam olduğu gibi kalır.
 */
export function planLimits(quota: PlanQuota, limits: EnvLimits): EnvLimits {
  if (quota.pagesPerScan === undefined) return limits;
  const pageViews = Math.min(quota.pagesPerScan * (quota.viewports ?? 1), limits.SCAN_MAX_PAGES);
  const maxMs = Math.min(limits.SCAN_MAX_MS, PLAN_BASE_MS + PLAN_PER_PAGE_VIEW_MS * pageViews);
  return { ...limits, SCAN_MAX_PAGES: pageViews, SCAN_MAX_MS: maxMs };
}

/**
 * İşin modu + plan kotası + runner'ın kalan süresi -> site profili. viewports 1 ise yalnız masaüstü.
 * Kalan süre azsa site sınırı daralır (timeout yerine kısmi sonuç).
 */
export function jobProfile(mode: ScanMode, limits: EnvLimits, remainingMs: number, quota: PlanQuota = {}): ScanProfile {
  const base = scanProfile(mode, planLimits(quota, limits));
  const profile = quota.viewports === 1 ? { ...base, viewports: base.viewports.slice(0, 1) } : base;
  return withMaxMs(profile, remainingMs - RESULT_RESERVE_MS);
}

async function processJob(job: ClaimedJob, ctx: JobContext): Promise<JobResult> {
  const { deps, now } = ctx;
  const started = now();
  const mode: ScanMode = deps.modeOverride ?? job.mode ?? DEFAULT_SCAN_MODE;
  const record = (outcome: JobOutcome, score: number | null, error: string | null, partial = false): JobRecord => ({
    id: job.id, host: job.host, outcome, mode, partial, score, durationMs: now() - started, error,
  });
  const fail = async (outcome: JobOutcome, error: string, ledger: Ledger): Promise<JobResult> => {
    log.warn(`[runner] ${job.id} (${job.host}) ${outcome}: ${error}`);
    const delivered = await deliver(deps.api, job, failedPayload(error));
    return { record: record(outcome, null, error), ledger, delivered };
  };

  const target = TargetUrlSchema.safeParse(job.host);
  if (!target.success) return fail('rejected', `Geçersiz host: ${formatZodError(target.error)}`, ctx.ledger);

  // API kuyruğu asıl kapıdır; RUNNER_SKIP_HOST_LEDGER=1 ile yerel defter atlanır (yeniden kuyruğa alma için).
  const skipLedger = process.env.RUNNER_SKIP_HOST_LEDGER === '1';
  const last = skipLedger ? null : lastScanWithinWindow(ctx.ledger, new URL(target.data).hostname, new Date(now()));
  if (last) return fail('daily_limit', `Bu host için son 24 saatte tam tarama yapıldı (${last}); günde en fazla 1.`, ctx.ledger);

  // Tarama başlamadan kaydedilir: başarısız taramalar da siteye yük bindirdiği için güne sayılır.
  const ledger = recordScan(ctx.ledger, new URL(target.data).hostname, new Date(now()));
  await deps.persistLedger(ledger).catch((err: unknown) => log.warn(`[runner] defter yazılamadı: ${errorMessage(err)}`));

  const profile = jobProfile(mode, deps.scanLimits ?? DEFAULT_SCAN_LIMITS, ctx.remainingMs, { pagesPerScan: job.pagesPerScan, viewports: job.viewports });
  const progress = createProgressReporter({
    send: (payload) => deps.api.reportProgress(job.id, payload),
    hosts: [new URL(target.data).hostname],
    now,
  });
  try {
    log.info(`[runner] ${job.id} taranıyor (${mode}, ${profile.maxPages} sayfa×görünüm, sınır ${Math.round(profile.maxMs / 1000)} sn + metrik ${Math.round(profile.metricsMaxMs / 1000)} sn): ${target.data} (runner kalan süre ${Math.round(ctx.remainingMs / 1000)} sn)`);
    const hardLimitMs = Math.min(ctx.remainingMs, totalMaxMs(profile) + SITE_GRACE_MS);
    const scanned = await withTimeout(deps.scanSite(target.data, { aiReview: job.aiReview === true, profile, onProgress: progress.report, onEvent: progress.event }), hardLimitMs);
    await settleProgress(progress);
    // Görüntüler sonuçtan önce (iş hâlâ running); yalnız yüklenen adlar rapora kalır.
    const uploadMs = Math.max(0, Math.min(SHOT_UPLOAD_MAX_MS, ctx.remainingMs - (now() - started) - RESULT_RESERVE_MS / 2));
    const uploaded = await uploadShots(deps.api, job.id, scanned.shots ?? [], { maxMs: uploadMs, now });
    const report = withUploadedShots(scanned.report, uploaded);
    await saveLocalReport(deps.reportDir, job, report);
    const payload = completedPayload(report);
    if (payload.truncated) log.warn(`[runner] ${job.id} raporu boyut sınırını aştı; sayfa ayrıntıları çıkarıldı.`);
    const delivered = await deliver(deps.api, job, payload);
    const partial = report.limits.timeLimitHit;
    log.info(`[runner] ${job.id} tamamlandı${partial ? ' (süre sınırı, kısmi)' : ''}: skor ${report.score ?? '-'}, ${report.findings.length} bulgu`);
    return { record: record('completed', report.score, null, partial), ledger, delivered };
  } catch (err) {
    await settleProgress(progress);
    const outcome: JobOutcome = err instanceof JobTimeoutError ? 'timeout' : 'failed';
    return fail(outcome, `Tarama başarısız: ${errorMessage(err)}`, ledger);
  }
}

export async function runRunner(deps: RunnerDeps): Promise<RunnerResult> {
  const now = deps.now ?? Date.now;
  const deadline = now() + deps.limits.timeLimitMs;
  let ledger = deps.ledger;
  let pending = deps.preclaimed ?? null;
  const jobs: JobRecord[] = [];
  let deliveryFailed = false;

  const finish = (stopReason: StopReason, fatal = false): RunnerResult => ({ jobs, stopReason, deliveryFailed, fatal, ledger });

  while (jobs.length < deps.limits.maxJobs) {
    const remainingMs = deadline - now();
    // Önceden alınmış iş her durumda işlenir (zaten "running"); yenisi yalnız yeterli süre varsa alınır.
    if (!pending && remainingMs < deps.limits.minJobBudgetMs) return finish('time_limit');
    let job: ClaimedJob | null = pending;
    pending = null;
    if (!job) {
      try {
        job = await deps.api.claim();
      } catch (err) {
        log.error(`[runner] claim başarısız: ${errorMessage(err)}`);
        // Geçici hata (ağ/5xx) bir sonraki cron'da düzelir; 401/400 gibi kalıcı hata insan müdahalesi ister.
        return finish('api_error', !(err instanceof ApiError && err.retryable));
      }
    }
    if (!job) return finish('queue_empty');
    const result = await processJob(job, { deps, ledger, remainingMs: Math.max(remainingMs, 1_000), now });
    jobs.push(result.record);
    ledger = result.ledger;
    deliveryFailed = deliveryFailed || !result.delivered;
  }
  return finish('max_jobs');
}
