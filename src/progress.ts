import { errorMessage, log } from './log.js';

/**
 * İlerleme kalp atışı (POST /v1/scan-jobs/:id/progress). En iyi çaba: gönderim hatası taramayı asla durdurmaz.
 *   - Aşama değişimi her zaman gönderilir (iş başına en çok 4).
 *   - Sayfa olayları (event + update) aralığa takılmaz: her sayfa×görünüm ayrı gövde, ayrı günlük satırı.
 *   - Aynı aşamadaki sayfa güncellemeleri en az `minIntervalMs` (2 sn) aralıkla; arada gelenler atlanır.
 *   - Gönderimler sıralıdır (önceki bitmeden sonraki başlamaz); sonuç gönderilmeden önce flush() beklenir.
 *   - Art arda `maxFailures` hatadan sonra iş için kapatılır (uç henüz yayında değilse gürültü yapmasın).
 *   - currentUrl yalnız iş host'unda (www. farkı yok) gönderilir; sorgu ve parça atılır. Başka host'a
 *     yönlenen siteler dahil diğer her durumda null ("host dışı yok").
 */

export const PROGRESS_STAGES = ['discovering', 'templates', 'scanning', 'finishing'] as const;
export type ProgressStage = (typeof PROGRESS_STAGES)[number];

export interface ProgressUpdate {
  readonly stage: ProgressStage;
  readonly pagesDone: number;
  readonly pagesTotal: number;
  readonly currentUrl: string | null;
}

/**
 * Runner günlük olayları (API: services/progress-events.ts SCAN_LOG_KEYS; web sözlüğü scan-log.ts).
 * shotsSkipped: ekran görüntüsü süresi (SCAN_SHOTS_MAX_MS) doldu, kalan görüntüler atlandı. params {count, seconds}.
 * pageScanned / pageSkipped: her sayfa×görünüm için ayrı (page-event.ts); API bunları türetmez.
 */
export type RunnerEventKey = 'shotsSkipped' | 'pageScanned' | 'pageSkipped';
export type RunnerEventParams = Readonly<Record<string, string | number | boolean>>;

export interface RunnerEvent {
  readonly key: RunnerEventKey;
  readonly params: RunnerEventParams;
}

export interface ProgressPayload extends ProgressUpdate {
  readonly elapsedMs: number;
  /** Ops. günlük olayları; API bilinmeyen anahtarı sessizce atar. */
  readonly events?: readonly RunnerEvent[];
}

export type OnProgress = (update: ProgressUpdate) => void;
/** update verilirse olay o durumla tek gövdede gider ve son durum olur (sayfa olayı: ayrı kalp atışı gerekmez). */
export type OnRunnerEvent = (key: RunnerEventKey, params: RunnerEventParams, update?: ProgressUpdate) => void;

export const PROGRESS_MIN_INTERVAL_MS = 2_000;
export const PROGRESS_MAX_FAILURES = 3;

export interface ProgressReporterOptions {
  readonly send: (payload: ProgressPayload) => Promise<void>;
  /** currentUrl için izinli host'lar (iş host'u). */
  readonly hosts: readonly string[];
  readonly now?: () => number;
  readonly minIntervalMs?: number;
  readonly maxFailures?: number;
}

export interface ProgressReporter {
  readonly report: OnProgress;
  /**
   * Olayı hemen gönderir (aralık sınırına takılmaz); kapalıysa yok sayılır. update verilirse gövdenin durumu
   * odur ve sonraki kalp atışı aralığı buradan sayılır; yoksa son bilinen durum.
   */
  readonly event: OnRunnerEvent;
  /** Kuyruktaki gönderimlerin bitmesini bekler (asla reddetmez). */
  readonly flush: () => Promise<void>;
  /** Sonraki report çağrılarını yok sayar (iş bitti ya da zaman aşımı). */
  readonly close: () => void;
}

const bareHost = (host: string): string => host.toLowerCase().replace(/^www\./, '');

/** İzinli host'taysa sorgusuz/parçasız URL, değilse null. */
export function sanitizeProgressUrl(url: string | null, hosts: ReadonlySet<string>): string | null {
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!hosts.has(bareHost(u.hostname))) return null;
  return `${u.origin}${u.pathname}`;
}

export function createProgressReporter(options: ProgressReporterOptions): ProgressReporter {
  const now = options.now ?? Date.now;
  const minIntervalMs = options.minIntervalMs ?? PROGRESS_MIN_INTERVAL_MS;
  const maxFailures = options.maxFailures ?? PROGRESS_MAX_FAILURES;
  const started = now();
  const hosts: ReadonlySet<string> = new Set(options.hosts.map(bareHost));
  let lastStage: ProgressStage | null = null;
  let lastUpdate: ProgressUpdate | null = null;
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let failures = 0;
  let closed = false;
  let chain: Promise<void> = Promise.resolve();

  const sendSafely = async (payload: ProgressPayload): Promise<void> => {
    if (closed || failures >= maxFailures) return;
    try {
      await options.send(payload);
      failures = 0;
    } catch (err) {
      failures += 1;
      const tail = failures >= maxFailures ? '; bu iş için ilerleme bildirimi kapatıldı' : '';
      log.warn(`[progress] gönderilemedi (${failures}/${maxFailures}): ${errorMessage(err)}${tail}`);
    }
  };

  const payloadOf = (update: ProgressUpdate, at: number): ProgressPayload => ({
    stage: update.stage,
    pagesDone: Math.max(0, Math.trunc(update.pagesDone)),
    pagesTotal: Math.max(0, Math.trunc(update.pagesTotal)),
    currentUrl: sanitizeProgressUrl(update.currentUrl, hosts),
    elapsedMs: Math.max(0, at - started),
  });

  const report: OnProgress = (update) => {
    if (closed || failures >= maxFailures) return;
    lastUpdate = update;
    const at = now();
    const stageChanged = update.stage !== lastStage;
    if (!stageChanged && at - lastSentAt < minIntervalMs) return;
    lastStage = update.stage;
    lastSentAt = at;
    const payload = payloadOf(update, at);
    chain = chain.then(() => sendSafely(payload));
  };

  const event: OnRunnerEvent = (key, params, update) => {
    if (closed || failures >= maxFailures) return;
    const at = now();
    if (update) {
      lastUpdate = update;
      lastStage = update.stage;
      lastSentAt = at;
    }
    // pagesDone <= pagesTotal API kuralı: son bilinen durum korunur; hiç durum yoksa sıfırlarla.
    const base: ProgressUpdate = lastUpdate ?? { stage: 'finishing', pagesDone: 0, pagesTotal: 0, currentUrl: null };
    const payload: ProgressPayload = { ...payloadOf(base, at), events: [{ key, params }] };
    chain = chain.then(() => sendSafely(payload));
  };

  return {
    report,
    event,
    flush: () => chain,
    close: () => {
      closed = true;
    },
  };
}
