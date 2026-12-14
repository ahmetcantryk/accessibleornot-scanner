import { z } from 'zod';
import type { ProgressPayload } from './progress.js';
import type { Report } from './report.js';
import { ScanModeSchema, type ScanMode } from './scan-limits.js';
import type { ReportMetrics } from './metrics.js';
import type { NeedsReviewItem, ReportPage } from './types.js';
import type { ShotFile } from './shot-math.js';
import type { ReportSummary } from './summary.js';

/**
 * Runner <-> API sözleşmesi (Faz 1, Deniz'in uçları):
 *   POST /v1/scan-jobs/claim        X-Runner-Token  -> 200 {success, data: {id, host} | null}  ya da 204 (iş yok)
 *   POST /v1/scan-jobs/:id/result   X-Runner-Token  gövde: ResultPayload -> 2xx
 * Zarf `api/src/lib/http.ts` ile aynı: {success, data, error}. Zarfsız {id, host} de kabul edilir.
 *
 * Sözleşme eki (2026-10-07, API henüz okumuyor; bilinmeyen alanlar atılıyor):
 *   - report.findings[].category: 'wcag' | 'best-practice'  (skor ve summary.topFindings yalnız 'wcag')
 *   - summary.bestPracticeCount, summary.needsReviewCount
 *   - needsReview (üst düzey, report.needsReview ile aynı): axe "incomplete" kayıtları
 *
 * Sözleşme eki (2026-10-08, Deniz):
 *   - claim yanıtındaki işte ops. `mode: "quick" | "full"` (yoksa ya da tanınmıyorsa "full").
 *   - POST /v1/scan-jobs/:id/progress  X-Runner-Token  gövde: ProgressPayload
 *       {stage: "discovering"|"templates"|"scanning"|"finishing", pagesDone, pagesTotal, currentUrl: string|null, elapsedMs}
 *     En iyi çaba: tek deneme, 5 sn zaman aşımı; hata taramayı durdurmaz. 2xx dışı yanıt ApiError.
 *   - result (completed) gövdesinde üst düzey `mode`; report.mode, report.limits
 *     ({maxMs, maxPages, viewports, timeLimitHit, pageLimitHit, candidatesBeforeCap, notScannedDueToTime}),
 *     report.quality.notScannedDueToTime. Süre sınırında status yine "completed", scoreReliable=false, summary.scoreCaveat dolu.
 *
 * Sözleşme eki (2026-10-08, metrikler + sayfa bulguları; API henüz okumuyor, bilinmeyen alanlar atılıyor):
 *   - result (completed) gövdesinde üst düzey `metrics` (report.metrics ile aynı; ReportMetrics, src/metrics.ts):
 *       {status: "complete"|"partial"|"skipped"|"disabled", engine, formFactor: "mobile", throttling: "simulate",
 *        planned, measured, skippedForTime, notes: string[],
 *        pages: [{url, templateKind, isHome, performance, accessibility, bestPractices, seo, lcpMs, clsScore, tbtMs,
 *                 fcpMs, ttfbMs, transferBytes, requests}]  (puanlar 0-100 tam sayı, süreler ms, CLS 3 hane; ölçülemeyen alan null),
 *        summary: {performance, seo, bestPractices}  (ölçülen sayfaların medyanı; ölçüm yoksa null)}
 *     axe'den sonra, ayrı bütçeyle ölçülür (SCAN_METRICS_MAX_MS, varsayılan 120 sn); hızlı modda yalnız ana sayfa,
 *     en çok 60 sn (2026-12-14). Bütçe biterse "partial"/"skipped";
 *     tarama yine "completed". report.limits.metricsMaxMs: metrik bütçesi (quick 60000).
 *   - report.pages[].findings: [{ruleId, impact, category, count, samples: [{selector, html}] (≤3)}] her sayfada var (boş olabilir).
 *   - Boyut sınırında kırpma sırası: needsReview örnekleri -> sayfa örnekleri (pages[].findings/violations/incomplete
 *     samples) -> sayfaların incomplete dizileri -> pages tamamen. metrics ve summary hiç kırpılmaz.
 *
 * Sözleşme eki (2026-10-08, ikinci motor IBM Equal Access, ADR-0005 §4.1; Deniz sonra alır, bilinmeyen alanlar atılıyor):
 *   - report.findings[] ve report.pages[].violations[]/findings[]: engines: ("axe"|"ibm")[], confirmedBy: 1|2,
 *     scoreEligible: boolean. findings[] ayrıca engineRuleId, confirmedNodes, titleTr, descriptionTr.
 *       engines ["axe","ibm"]: iki motor aynı öğe + aynı WCAG ölçütünde buldu (confirmedBy 2, "2 motor doğruladı").
 *       engines ["ibm"]: IBM'e özgü; ruleId "ibm-<kebab>" (API deseni ^[a-z0-9-]+$), category "wcag", scoreEligible false.
 *     DİKKAT (API): scoreEligible=false + category "wcag" bulgu skor dışıdır; findings_open ve WCAG listesinde
 *     sayılmamalı. API bunu okuyana kadar runner'da SCAN_ENGINES=axe ile IBM kapatılabilir.
 *   - summary.ibmOnlyCount (IBM'e özgü kural sayısı), summary.confirmedCount; summary.totalFindings ve topFindings yalnız
 *     skora giren (axe WCAG) bulgulardan.
 *   - report.tool.engines {axe, ibm|null}, report.tool.ibmPolicy, report.engines (motor süreleri, IBM birleştirme sayıları,
 *     missingTextTr). engineVersion (= report.tool.name) artık axe sürümünü taşır: "accessibleornot-scanner@0.1.0+axe@4.14.0".
 *
 * Sözleşme eki (2026-10-08, görsel kanıt; Can):
 *   - PUT /v1/scan-jobs/:id/assets/:name  X-Runner-Token  content-type image/jpeg|image/png, gövde ham bayt (≤ 1 MB).
 *     name: home-desktop.jpg | home-mobile.jpg | f-<ruleId>.jpg. Sonuçtan ÖNCE gönderilir (iş running iken).
 *     2xx dışı ApiError; 404/405 (uç yayında değil) sonraki yüklemeleri durdurur. Hata taramayı/sonucu bozmaz.
 *   - report.shots {home: {desktop: ad|null, mobile: ad|null}}, report.findings[].shotKey: ad|null.
 *     Yalnız yüklenebilen adlar kalır (report.ts withUploadedShots); eski API alanları atar.
 *   - progress gövdesinde ops. events: [{key: "shotsSkipped", params: {count, seconds}}] (SCAN_SHOTS_MAX_MS doldu).
 *   - Her sayfa×görünüm için ayrı events: [{key: "pageScanned", params: {url (path), findings (skora giren kural), ms, pagesDone, pagesTotal, viewport}}]
 *     ya da [{key: "pageSkipped", params: {url, reason}}] (page-event.ts); API pageScanned türetmez.
 *
 * Sözleşme eki (2026-10-08, EN rapor + kapsam + görünüm; Can, API tarafı Deniz):
 *   - report.findings[].titleEn, descriptionEn (İngilizce; API kırpar: 300 / 1000 karakter). axe: help / description;
 *     IBM'e özgü: IBM kural mesajı ("group") / ilk sonucun somut mesajı (başlıkla aynıysa ""). İki motor aynı kuralda
 *     buluşursa axe metni önceliklidir (engine-merge.ts ruleTextEn). report.pages[].violations[].description da gider.
 *   - report.coverage (coverage.ts Coverage, buildCoverage(discovery, scans)):
 *       {siteType: SiteType|null, discovered, sitemapUrls, scanned, selected,
 *        byTemplate: {<PageKind>: {discovered, selected, scanned}}  (yalnız sıfır olmayan türler),
 *        skippedReason: {<neden>: sayı}  (sıfırlar atılır; robots, fileType, sitemapOffOrigin, sitemapUrlCap, sitemapChildCap,
 *          sitemapUnreadable, perTemplateCap, pageLimit, blocked, error, circuitBreaker, timeLimit)}
 *     scanned/selected tekil URL (görünümden bağımsız). siteType keşif taslağı yoksa (eski çağrı) null.
 *   - pageScanned params'a viewport: "desktop" | "mobile" eklendi (params ≤ 300 B sınırı içinde).
 *
 * Sözleşme eki (2026-10-08, plan kotası; Deniz):
 *   - claim yanıtındaki işte ops. `pagesPerScan: 1..100` ve `viewports: 1..2` (talep sahibinin planı; quick ve sahipsiz: 3 / 1).
 *     Runner: SCAN_MAX_PAGES = min(pagesPerScan × viewports, ortam), SCAN_MAX_MS = min(ortam, 90 sn + 15 sn × sayfa×görünüm);
 *     viewports 1 ise gelişmiş tarama yalnız masaüstü (runner-core.ts planLimits/jobProfile). Yoksa ya da aralık dışıysa ortam sınırları.
 *
 * Sözleşme eki (2026-10-09, sayfa süre kırılımı, backlog #69; Can):
 *   - pageScanned params: {url, findings, ms, pagesDone, pagesTotal, viewport, navMs, axeMs, ibmMs, shotsMs} (page-event.ts).
 *     navMs/axeMs/ibmMs/shotsMs yeni; süre kaydı olmayan taramada gönderilmez. En kötü durumda params ≤ 300 B (test).
 *   - Anlam değişikliği (2026-10-09): ms artık sayfanın görüntü DAHİL toplam süresidir (PageTiming.totalMs =
 *     durationMs + shotsMs). Önceden görüntü hariç durationMs'ti. Web ve API ms'yi yalnız gösterir; ek alanları yok sayar.
 *   - report.pages[].timing {waitMs, navMs, consentMs, axeMs, ibmMs, shotsMs, totalMs}: API saklamaz (schemas/scan-extras.ts
 *     pageScanSchema z.object, bilinmeyen alanı atar). Kırılım yalnız runner'ın rapor JSON'unda (Actions artifact,
 *     RUNNER_REPORT_DIR) ve Actions günlüğünde (sayfa satırı + tarama sonu medyan/p90 satırı) kalır.
 *
 * Sözleşme eki (2026-12-14, anlam kontrolü): claim'de ops. `aiReview: boolean`; sonuçta report.meaning (meaning/types.ts
 *   MeaningReview: status, model, costUsd, checked, items, note). costUsd API'de aylık toplanır; sınır dolunca aiReview false.
 */

export const RESULT_STATUS = { completed: 'completed', failed: 'failed' } as const;
export type ResultStatus = (typeof RESULT_STATUS)[keyof typeof RESULT_STATUS];

const REQUEST_TIMEOUT_MS = 30_000;
/** İlerleme kalp atışı taramayı bekletmesin diye kısa tutulur. */
const PROGRESS_TIMEOUT_MS = 5_000;
const RESULT_RETRIES = 3;
const RETRY_BASE_MS = 2_000;
/** API sonucu en fazla ~5 MB kabul eder (ADR-0003 §5.4); güvenlik payı bırakılır. */
export const MAX_RESULT_BYTES = 4_500_000;
export const MAX_ERROR_LENGTH = 500;

export const ClaimedJobSchema = z.object({
  id: z.string().min(1).max(128),
  host: z.string().min(1).max(253),
  /** Yoksa ya da tanınmayan bir değerse tam tarama (alınmış iş sözleşme farkı yüzünden takılmasın). */
  mode: ScanModeSchema.optional().catch(undefined),
  /** Plan kotası (2026-10-08): talep sahibinin planındaki sayfa sınırı; yoksa/bozuksa ortam sınırları (SCAN_MAX_PAGES). */
  pagesPerScan: z.number().int().min(1).max(100).optional().catch(undefined),
  /** 1: yalnız masaüstü; 2: + mobil. Yoksa/bozuksa modun görünümleri. */
  viewports: z.number().int().min(1).max(2).optional().catch(undefined),
  /** Claude ile anlam kontrolü açık mı: API aylık harcamaya bakar. Yoksa kapalı. */
  aiReview: z.boolean().optional().catch(undefined),
});
export type ClaimedJob = z.infer<typeof ClaimedJobSchema>;

const ClaimEnvelopeSchema = z.object({ success: z.literal(true), data: ClaimedJobSchema.nullable() });

export interface CompletedPayload {
  readonly status: typeof RESULT_STATUS.completed;
  readonly mode: ScanMode;
  readonly score: number | null;
  /** API'nin ScanResultInput alanlarına doğrudan eşlenebilsin diye rapordan düzleştirilmiş alanlar. */
  readonly scoreReliable: boolean;
  readonly engineVersion: string;
  readonly pagesScanned: number;
  readonly coverage: Readonly<Record<string, number>>;
  /** Yönlendirme sonrası asıl köken (ör. lcwaikiki.com -> https://www.lcw.com); sayfa URL'leri bu kökendedir. */
  readonly finalOrigin: string;
  readonly summary: ReportSummary;
  /** "İncelenmeli" (axe incomplete) kayıtları; ihlal değildir, skora girmez. */
  readonly needsReview: readonly NeedsReviewItem[];
  /** Lighthouse sayfa metrikleri (report.metrics ile aynı); hiç kırpılmaz. */
  readonly metrics: ReportMetrics;
  readonly report: Report;
  /** Rapor boyut sınırını aştığı için içerik kırpıldıysa true (sıra: needsReview örnekleri, sayfa örnekleri, sayfa ayrıntıları). */
  readonly truncated: boolean;
}

export interface FailedPayload {
  readonly status: typeof RESULT_STATUS.failed;
  readonly score: null;
  readonly error: string;
}

export type ResultPayload = CompletedPayload | FailedPayload;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RunnerApi {
  readonly claim: () => Promise<ClaimedJob | null>;
  readonly submitResult: (jobId: string, payload: ResultPayload) => Promise<void>;
  /** Tek deneme; çağıran hatayı yutar (progress.ts). */
  readonly reportProgress: (jobId: string, payload: ProgressPayload) => Promise<void>;
  /** Görsel kanıt yüklemesi (PUT .../assets/:name); 2xx dışı ApiError. */
  readonly uploadAsset: (jobId: string, file: ShotFile) => Promise<void>;
}

export interface ApiClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly retryBaseMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 5xx, 408, 429 ve ağ hataları yeniden denenir; diğer 4xx denenmez (yanlış istek/kimlik). */
const isRetryableStatus = (status: number): boolean => status >= 500 || status === 408 || status === 429;

export function failedPayload(error: string): FailedPayload {
  return { status: RESULT_STATUS.failed, score: null, error: error.slice(0, MAX_ERROR_LENGTH) };
}

const fits = (payload: CompletedPayload): boolean => Buffer.byteLength(JSON.stringify(payload), 'utf8') <= MAX_RESULT_BYTES;

const withReport = (base: CompletedPayload, report: Report): CompletedPayload => ({ ...base, report, needsReview: report.needsReview, truncated: true });

/** Görüntü yüklemesi: tek deneme + geçici hatada bir yeniden deneme. */
const ASSET_TIMEOUT_MS = 15_000;
const ASSET_RETRIES = 1;

/** Sayfa kaydından örnek düğümleri atar (kural, etki, sayı kalır). */
const pageWithoutSamples = (p: ReportPage): ReportPage => ({
  ...p,
  findings: p.findings.map((f) => ({ ...f, samples: [] })),
  violations: p.violations.map((v) => ({ ...v, samples: [] })),
  incomplete: p.incomplete.map((i) => ({ ...i, samples: [] })),
});

/** Sayfa kaydından "incelenmeli" dizisini atar; `findings` ve `violations` (örneksiz) kalır (API sayfa dökümünü violations'tan okuyabilir). */
const pageWithoutIncomplete = (p: ReportPage): ReportPage => ({ ...pageWithoutSamples(p), incomplete: [] });

/**
 * Boyut sınırı aşılırsa kademeli kırpma: (1) needsReview örnekleri atılır (kural, sayı, metin kalır);
 * (2) sayfa örnekleri atılır; (3) sayfaların incelenmeli dizileri atılır (findings/violations örneksiz kalır);
 * (4) sayfa ayrıntıları çıkarılır ve bulgu örnekleri 1'e indirilir. Özet, metrikler ve bulgu listesi her zaman kalır.
 */
export function completedPayload(report: Report): CompletedPayload {
  const q = report.quality;
  const full: CompletedPayload = {
    status: RESULT_STATUS.completed,
    mode: report.mode,
    score: report.score,
    scoreReliable: report.summary.scoreReliable,
    engineVersion: report.tool.name,
    pagesScanned: q.scanned,
    coverage: { coreTemplatesFound: q.coreTemplatesFound, coreTemplatesTotal: q.coreTemplatesTotal, pageViewportsPlanned: q.pageViewportsPlanned, scanned: q.scanned, errorRate: q.errorRate },
    finalOrigin: report.target,
    summary: report.summary,
    needsReview: report.needsReview,
    metrics: report.metrics,
    report,
    truncated: false,
  };
  if (fits(full)) return full;
  const noReviewSamples: Report = { ...report, needsReview: report.needsReview.map((n) => ({ ...n, samples: [] })) };
  const step1 = withReport(full, noReviewSamples);
  if (fits(step1)) return step1;
  const noPageSamples: Report = { ...noReviewSamples, pages: noReviewSamples.pages.map(pageWithoutSamples) };
  const step2 = withReport(full, noPageSamples);
  if (fits(step2)) return step2;
  const noIncomplete: Report = { ...noPageSamples, pages: noPageSamples.pages.map(pageWithoutIncomplete) };
  const step3 = withReport(full, noIncomplete);
  if (fits(step3)) return step3;
  const slim: Report = { ...noReviewSamples, pages: [], findings: report.findings.map((f) => ({ ...f, samples: f.samples.slice(0, 1) })) };
  return withReport(full, slim);
}

export function createApiClient(options: ApiClientOptions): RunnerApi {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const retryBaseMs = options.retryBaseMs ?? RETRY_BASE_MS;

  const post = async (path: string, body: unknown, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<Response> => {
    try {
      return await fetchImpl(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-runner-token': options.token },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new ApiError(`API'ye ulaşılamadı (${path}): ${err instanceof Error ? err.message : String(err)}`, null, true);
    }
  };

  const claim = async (): Promise<ClaimedJob | null> => {
    const res = await post('/v1/scan-jobs/claim', {});
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) throw new ApiError(`claim başarısız: HTTP ${res.status} ${text.slice(0, 200)}`, res.status, isRetryableStatus(res.status));
    const json: unknown = text ? JSON.parse(text) : null;
    if (json === null) return null;
    const enveloped = ClaimEnvelopeSchema.safeParse(json);
    if (enveloped.success) return enveloped.data.data;
    const bare = ClaimedJobSchema.safeParse(json);
    if (bare.success) return bare.data;
    throw new ApiError(`claim yanıtı beklenen biçimde değil: ${text.slice(0, 200)}`, res.status, false);
  };

  const submitResult = async (jobId: string, payload: ResultPayload): Promise<void> => {
    const path = `/v1/scan-jobs/${encodeURIComponent(jobId)}/result`;
    let lastError: ApiError | null = null;
    for (let attempt = 0; attempt <= RESULT_RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(retryBaseMs * 2 ** (attempt - 1));
      try {
        const res = await post(path, payload);
        if (res.ok) return;
        const text = await res.text();
        lastError = new ApiError(`result başarısız: HTTP ${res.status} ${text.slice(0, 200)}`, res.status, isRetryableStatus(res.status));
      } catch (err) {
        lastError = err instanceof ApiError ? err : new ApiError(String(err), null, true);
      }
      if (!lastError.retryable) break;
    }
    throw lastError ?? new ApiError('result başarısız', null, false);
  };

  const reportProgress = async (jobId: string, payload: ProgressPayload): Promise<void> => {
    const res = await post(`/v1/scan-jobs/${encodeURIComponent(jobId)}/progress`, payload, PROGRESS_TIMEOUT_MS);
    if (res.ok) {
      await res.body?.cancel();
      return;
    }
    const text = await res.text();
    throw new ApiError(`progress başarısız: HTTP ${res.status} ${text.slice(0, 200)}`, res.status, isRetryableStatus(res.status));
  };

  const putAsset = async (jobId: string, file: ShotFile): Promise<Response> => {
    const path = `/v1/scan-jobs/${encodeURIComponent(jobId)}/assets/${encodeURIComponent(file.name)}`;
    try {
      return await fetchImpl(`${base}${path}`, {
        method: 'PUT',
        headers: { 'content-type': file.contentType, 'x-runner-token': options.token },
        // Kopya: BodyInit yalnız ArrayBuffer tabanlı görünümü kabul eder (Buffer havuzu SharedArrayBuffer olabilir).
        body: new Uint8Array(file.bytes),
        signal: AbortSignal.timeout(ASSET_TIMEOUT_MS),
      });
    } catch (err) {
      throw new ApiError(`API'ye ulaşılamadı (${path}): ${err instanceof Error ? err.message : String(err)}`, null, true);
    }
  };

  const uploadAsset = async (jobId: string, file: ShotFile): Promise<void> => {
    let lastError: ApiError | null = null;
    for (let attempt = 0; attempt <= ASSET_RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(retryBaseMs);
      try {
        const res = await putAsset(jobId, file);
        if (res.ok) {
          await res.body?.cancel();
          return;
        }
        const text = await res.text();
        lastError = new ApiError(`asset başarısız: HTTP ${res.status} ${text.slice(0, 200)}`, res.status, isRetryableStatus(res.status));
      } catch (err) {
        lastError = err instanceof ApiError ? err : new ApiError(String(err), null, true);
      }
      if (!lastError.retryable) break;
    }
    throw lastError ?? new ApiError('asset başarısız', null, false);
  };

  return { claim, submitResult, reportProgress, uploadAsset };
}
