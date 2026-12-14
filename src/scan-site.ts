import type { Browser, BrowserContext } from 'playwright';
import { launchBrowser, createContext, type LaunchOptions } from './browser.js';
import {
  checkStatement,
  collectStatementLinks,
  findStatementLink,
  NOT_CHECKED_STATEMENT,
  playwrightStatusFetcher,
  STATEMENT_TIMEOUT_MS,
  type LegalSignals,
  type StatementLinkCandidate,
} from './accessibility-statement.js';
import { createBudget, type Budget } from './budget.js';
import { BROWSER_CLOSE_MAX_MS, MIN_PAGE_BUDGET_MS, MIN_REQUEST_INTERVAL_MS } from './config.js';
import { discover } from './discover.js';
import { errorMessage, log } from './log.js';
import { freePort, LIGHTHOUSE_ENGINE, openLighthouseSession, type MetricsSession } from './lighthouse.js';
import { startMeaning, type MeaningOutcome } from './meaning/review.js';
import { disabledMetrics, runMetricsLoop, selectMetricTargets, type ReportMetrics } from './metrics.js';
import { hostGuard, SsrfBlockedError } from './net-guard.js';
import { planPages, selectQuick, type PagePlan } from './plan.js';
import { createThrottle, loadRobots, type RobotsPolicy, type Throttle } from './politeness.js';
import { pageEvent } from './page-event.js';
import { summarizeTimings, timingSummaryLine } from './page-timing.js';
import type { OnProgress, OnRunnerEvent, ProgressStage, ProgressUpdate } from './progress.js';
import { buildReport, type Report, type ScanRunInfo } from './report.js';
import { safeGet } from './safe-request.js';
import { DEFAULT_SCAN_MODE, metricsDisabledNote, QUICK_TEMPLATE_PAGES, scanProfile, type ScanProfile } from './scan-limits.js';
import type { ScanLoopResult } from './scan-loop.js';
import { scanPages } from './scan.js';
import { createShotCollector, EMPTY_SHOTS_RESULT, type ShotsResult } from './shot-collector.js';
import { shotsProfile, type ShotFile, type ShotsProfile } from './shot-math.js';
import { playwrightCapturer } from './shots.js';
import type { DiscoveryResult, PageCandidate, PageScan } from './types.js';

/**
 * Tek bir sitenin uçtan uca taraması: köken çözümleme -> robots.txt -> keşif -> axe taraması -> rapor.
 * CLI ve runner aynı akışı kullanır; dosya yazmak ya da API'ye göndermek çağıranın işidir.
 * Sert sınırlar (ScanProfile): toplam süre, sayfa×görünüm sayısı, sayfa başına 30 sn yükleme.
 * Süre sınırına takılan tarama hata değildir: o ana kadarki sayfalarla kısmi rapor döner (skor güvenilmez).
 */

export interface ScanOptions {
  /** Claude ile anlam kontrolü; varsayılan kapalı. */
  readonly aiReview?: boolean;
  /** Varsayılan: tam mod, ortamdaki SCAN_MAX_MS / SCAN_MAX_PAGES. */
  readonly profile?: ScanProfile;
  /** İlerleme kalp atışı; hataları çağıranın sorunudur, taramayı etkilemez. */
  readonly onProgress?: OnProgress;
  /** Günlük olayı (ör. shotsSkipped); ilerleme gövdesinin events alanıyla gider. */
  readonly onEvent?: OnRunnerEvent;
  /** Görsel kanıt sınırları; varsayılan: moda göre, SCAN_SHOTS_MAX_MS (0 = kapalı). */
  readonly shots?: ShotsProfile;
}

export interface SiteScanResult {
  readonly report: Report;
  /** Ana sayfa taranabildi mi (robots yasağı, bot koruması, ağ hatası değilse true). */
  readonly scannable: boolean;
  /** Yüklenecek görüntüler (rapordaki shots/shotKey adlarıyla aynı); yoksa boş. */
  readonly shots?: readonly ShotFile[];
}

export type ScanSite = (url: string, options?: ScanOptions) => Promise<SiteScanResult>;

type Emit = (stage: ProgressStage, pagesDone: number, pagesTotal: number, currentUrl: string | null) => void;
/** Sayfa×görünüm bitti: günlük olayı (url, findings) güncel durumla tek bildirimde. */
type PageDone = (pagesDone: number, pagesTotal: number, url: string, scan: PageScan) => void;

interface SessionContext {
  /** Claude ile anlam kontrolü istendi mi (API aylık sınıra göre karar verir). */
  readonly aiReview: boolean;
  readonly profile: ScanProfile;
  readonly shots: ShotsProfile;
  readonly budget: Budget;
  readonly throttle: Throttle;
  readonly emit: Emit;
  readonly pageDone: PageDone;
}

interface SessionResult {
  readonly discovery: DiscoveryResult;
  readonly loop: ScanLoopResult;
  readonly plan: PagePlan;
  readonly metrics: ReportMetrics;
  readonly shots: ShotsResult;
  readonly legal: LegalSignals;
  readonly meaning: MeaningOutcome;
}

const NOT_CHECKED_LEGAL: LegalSignals = { accessibilityStatement: NOT_CHECKED_STATEMENT };
/** Beyan isteğinin alt sınırı: Playwright'ta 0 "sınırsız" demektir. */
const MIN_STATEMENT_TIMEOUT_MS = 1_000;

/**
 * EAA/BFSG beyan linki: ana sayfadan okunan linklerden seçilir, aynı kökendeyse tek kibar GET ile doğrulanır
 * (hız sınırı + robots + net-guard). Ana sayfa linkleri okunamadıysa "denetlenmedi". WCAG dışı, skora girmez.
 */
async function checkLegal(links: readonly StatementLinkCandidate[] | null, origin: string, request: BrowserContext['request'], robots: RobotsPolicy, ctx: SessionContext): Promise<LegalSignals> {
  if (links === null) return NOT_CHECKED_LEGAL;
  const timeout = Math.max(MIN_STATEMENT_TIMEOUT_MS, ctx.budget.cap(STATEMENT_TIMEOUT_MS));
  const accessibilityStatement = await checkStatement(findStatementLink(links, origin), {
    isAllowed: robots.isAllowed,
    fetchStatus: playwrightStatusFetcher(request, ctx.throttle, timeout),
  });
  log.info(`Erişilebilirlik beyanı (EAA/BFSG, skor dışı): ${accessibilityStatement.status}${accessibilityStatement.url ? ` ${accessibilityStatement.url} (${accessibilityStatement.reachability})` : ''}`);
  return { accessibilityStatement };
}

const EMPTY_LOOP: ScanLoopResult = { scans: [], planned: 0, timeLimitHit: false, notScanned: 0 };
const EMPTY_PLAN: PagePlan = { candidates: [], candidatesBeforeCap: 0, pageLimitHit: false };

/** Yönlendirmeleri izleyip asıl kökeni bulur (örn. lcwaikiki.com -> lcw.com); robots.txt asıl kökten okunmalı. */
async function resolveOrigin(url: string, context: BrowserContext, throttle: Throttle): Promise<string> {
  await throttle.wait();
  try {
    const res = await safeGet(context.request, url, { timeout: 20_000 });
    const finalOrigin = new URL(res.url()).origin;
    if (finalOrigin !== new URL(url).origin) log.info(`Yönlendirme: ${new URL(url).origin} -> ${finalOrigin}`);
    return finalOrigin;
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    log.warn(`Köken çözümlenemedi, girdi kullanılacak: ${errorMessage(err)}`);
    return new URL(url).origin;
  }
}

const isHttp2Failure = (d: DiscoveryResult): boolean => d.homeStatus === 'error' && d.notes.some((n) => n.includes('ERR_HTTP2_PROTOCOL_ERROR'));

/** Mod ve sayfa sınırına göre taranacak adaylar. */
function planFor(discovery: DiscoveryResult, profile: ScanProfile): PagePlan {
  const candidates = profile.mode === 'quick' ? selectQuick(discovery.selected, QUICK_TEMPLATE_PAGES) : discovery.selected;
  return planPages(candidates, profile.viewports.length, profile.maxPages);
}

/**
 * Lighthouse ölçümü: axe taramasından SONRA, aynı tarayıcıda, axe'den ayrı bütçeyle (profile.metricsMaxMs; bu aşamada başlar).
 * Lighthouse yalnız ilk ölçümde yüklenir; bütçe yetmezse hiç yüklenmez. Hata taramayı bozmaz: ölçülemeyen sayfa notlara düşer.
 */
async function collectMetrics(port: number | null, candidates: readonly PageCandidate[], scans: readonly PageScan[], ctx: SessionContext): Promise<ReportMetrics> {
  const disabledNote = metricsDisabledNote(ctx.profile);
  if (port === null || disabledNote !== null) return disabledMetrics(LIGHTHOUSE_ENGINE, disabledNote ?? 'Metrik ölçümü kapalı.');
  const targets = selectMetricTargets(candidates, scans, ctx.profile.metricsPages);
  if (targets.length === 0) return disabledMetrics(LIGHTHOUSE_ENGINE, 'Ölçülecek taranmış sayfa yok.');
  const scanned = scans.length;
  // Oturum ilk ölçümde açılır (Lighthouse içe aktarımı ~3 sn); bütçe yetmezse hiç açılmaz.
  const lazy: { session: Promise<MetricsSession> | null } = { session: null };
  const measure = async (pageUrl: string, timeoutMs: number) => {
    ctx.emit('finishing', scanned, scanned, pageUrl); // bekleme ekranı "hız ölçülüyor" adımına ölçüm başlarken geçsin
    lazy.session ??= openLighthouseSession(port, ctx.throttle);
    return (await lazy.session).measure(pageUrl, timeoutMs);
  };
  try {
    const metrics = await runMetricsLoop(targets, {
      measure,
      budget: createBudget(ctx.profile.metricsMaxMs),
      engine: LIGHTHOUSE_ENGINE,
      onPage: (done, total, pageUrl) => {
        log.info(`[metrics] ${done}/${total} ${pageUrl}`);
        ctx.emit('finishing', scanned, scanned, pageUrl);
      },
    });
    log.info(`Metrikler: ${metrics.status}, ${metrics.measured}/${metrics.planned} sayfa${metrics.notes.length > 0 ? ` (${metrics.notes.join(' · ')})` : ''}`);
    return metrics;
  } finally {
    if (lazy.session) await lazy.session.then((s) => s.close(), () => undefined);
  }
}

function logShots(r: ShotsResult): void {
  if (r.maxMs <= 0) return;
  const crops = Object.keys(r.refs.findings).length;
  const home = [r.refs.home.desktop, r.refs.home.mobile].filter(Boolean).length;
  log.info(`Görsel kanıt: ${home} ana sayfa görüntüsü, ${crops} bulgu kırpması, ${Math.round(r.spentMs / 100) / 10} sn${r.skipped > 0 ? ` (süre sınırı: ${r.skipped} görüntü atlandı)` : ''}`);
}

async function runSession(url: string, options: LaunchOptions, ctx: SessionContext): Promise<SessionResult> {
  const { profile, budget, throttle, emit, pageDone } = ctx;
  const debugPort = metricsDisabledNote(profile) === null ? await freePort() : null;
  const browser = await launchBrowser({ ...options, debugPort });
  const meaning = startMeaning(ctx.aiReview);
  try {
    const context = await createContext(browser, 'desktop');
    const origin = await resolveOrigin(url, context, throttle);
    const robots = await loadRobots(origin, context.request, throttle);
    throttle.raiseInterval(robots.intervalMs);
    log.info(`robots.txt (${origin}): ${robots.summary.status}, ana sayfa izinli: ${robots.summary.homeAllowed}, aralık ${robots.intervalMs} ms`);

    const home: { links: StatementLinkCandidate[] | null; origin: string } = { links: null, origin };
    const discovery = await discover(origin, {
      context,
      throttle,
      robots,
      options: { ...profile, budget, onTemplates: () => emit('templates', 0, 0, origin) },
      onHome: async (page, finalOrigin) => {
        home.links = await collectStatementLinks(page);
        home.origin = finalOrigin.origin;
      },
    });
    const legal = discovery.homeStatus === 'ok' ? await checkLegal(home.links, home.origin, context.request, robots, ctx) : NOT_CHECKED_LEGAL;
    await context.close();
    log.info(`Keşif: platform=${discovery.platform}, ${discovery.linksFound} link, aday=${JSON.stringify(discovery.candidatesByTemplate)}, seçilen=${discovery.selected.length}`);
    discovery.notes.forEach((n) => log.info(`  not: ${n}`));
    if (discovery.homeStatus !== 'ok') {
      const metrics = disabledMetrics(LIGHTHOUSE_ENGINE, metricsDisabledNote(profile) ?? 'Ana sayfa taranamadı.');
      return { discovery, loop: { ...EMPTY_LOOP, timeLimitHit: budget.expired() }, plan: EMPTY_PLAN, metrics, shots: EMPTY_SHOTS_RESULT, legal, meaning: await meaning.result() };
    }

    const plan = planFor(discovery, profile);
    emit('scanning', 0, plan.candidates.length * profile.viewports.length, null);
    const shots =
      ctx.shots.maxMs > 0
        ? createShotCollector({ profile: ctx.shots, viewports: profile.viewports, capturer: playwrightCapturer, siteRemainingMs: budget.remainingMs })
        : null;
    const loop = await scanPages(browser, plan.candidates, throttle, {
      viewports: profile.viewports,
      engines: profile.engines,
      budget,
      onPage: pageDone,
      shots,
      onHome: meaning.onHome,
    });
    const shotsResult = shots?.result() ?? EMPTY_SHOTS_RESULT;
    logShots(shotsResult);
    const timingLine = timingSummaryLine(summarizeTimings(loop.scans));
    if (timingLine) log.info(timingLine);
    const capNote = plan.pageLimitHit
      ? [`Sayfa sınırı (${profile.maxPages} sayfa×görünüm): ${plan.candidatesBeforeCap} adaydan ${plan.candidates.length} sayfa, şablonlar arasında sırayla seçildi.`]
      : [];
    const metrics = await collectMetrics(debugPort, plan.candidates, loop.scans, ctx);
    return { discovery: { ...discovery, selected: plan.candidates, notes: [...discovery.notes, ...capNote] }, loop, plan, metrics, shots: shotsResult, legal, meaning: await meaning.result() };
  } finally {
    await closeBrowser(browser);
  }
}

/** Kapatma süre bütçesinin dışında kalmasın diye sınırlı beklenir; süreç çıkışında Playwright tarayıcıyı zaten sonlandırır. */
async function closeBrowser(browser: Browser): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), BROWSER_CLOSE_MAX_MS);
  });
  const closing = browser.close().then(
    () => 'closed' as const,
    (err: unknown) => {
      log.warn(`Tarayıcı kapatılamadı: ${errorMessage(err)}`);
      return 'closed' as const;
    },
  );
  const outcome = await Promise.race([closing, cap]).finally(() => clearTimeout(timer));
  if (outcome === 'timeout') log.warn(`Tarayıcı ${BROWSER_CLOSE_MAX_MS / 1000} sn içinde kapanmadı; beklemeden devam ediliyor.`);
}

async function http1Fallback(url: string, ctx: SessionContext): Promise<SessionResult> {
  log.warn('Ana sayfa HTTP/2 protokol hatası verdi; yedek yol: HTTP/1.1 ile yeniden deneniyor.');
  const second = await runSession(url, { disableHttp2: true }, ctx);
  const notes = ['HTTP/2 bağlantısı kesildi (ERR_HTTP2_PROTOCOL_ERROR); HTTP/1.1 yedek yolu kullanıldı.', ...second.discovery.notes];
  return { ...second, discovery: { ...second.discovery, notes } };
}

function runInfo(profile: ScanProfile, result: SessionResult): ScanRunInfo {
  return {
    mode: profile.mode,
    engines: profile.engines,
    limits: {
      maxMs: profile.maxMs,
      metricsMaxMs: profile.metricsMaxMs,
      maxPages: profile.maxPages,
      viewports: profile.viewports,
      timeLimitHit: result.loop.timeLimitHit,
      pageLimitHit: result.plan.pageLimitHit,
      candidatesBeforeCap: result.plan.candidatesBeforeCap,
      notScannedDueToTime: result.loop.notScanned,
    },
  };
}

/** Girdi URL'si önceden doğrulanmış olmalı (http(s), herkese açık alan adı). DNS kontrolü burada yapılır. */
export const scanSite: ScanSite = async (url, options = {}) => {
  const reason = await hostGuard.checkUrl(url);
  if (reason) throw new SsrfBlockedError(reason);
  const profile = options.profile ?? scanProfile(DEFAULT_SCAN_MODE);
  const startedAt = new Date();
  const budget = createBudget(profile.maxMs);
  const emit: Emit = (stage, pagesDone, pagesTotal, currentUrl) => options.onProgress?.({ stage, pagesDone, pagesTotal, currentUrl });
  const pageDone: PageDone = (pagesDone, pagesTotal, pageUrl, scan) => {
    const update: ProgressUpdate = { stage: 'scanning', pagesDone, pagesTotal, currentUrl: pageUrl };
    if (options.onEvent) {
      const ev = pageEvent(scan, pagesDone, pagesTotal);
      options.onEvent(ev.key, ev.params, update);
    } else {
      options.onProgress?.(update);
    }
  };
  const ctx: SessionContext = { aiReview: options.aiReview === true, profile, shots: options.shots ?? shotsProfile(profile.mode), budget, throttle: createThrottle(MIN_REQUEST_INTERVAL_MS), emit, pageDone };
  log.info(`Tarama modu: ${profile.mode}, sınır ${Math.round(profile.maxMs / 1000)} sn / ${profile.maxPages} sayfa×görünüm (${profile.viewports.join('+')}), motorlar: ${profile.engines.join('+')}`);

  emit('discovering', 0, 0, url);
  const first = await runSession(url, { disableHttp2: false }, ctx);
  const canRetry = budget.remainingMs() >= MIN_PAGE_BUDGET_MS * 2;
  const result = isHttp2Failure(first.discovery) && canRetry ? await http1Fallback(url, ctx) : first;

  emit('finishing', result.loop.scans.length, result.loop.planned, null);
  if (result.shots.skipped > 0) options.onEvent?.('shotsSkipped', { count: result.shots.skipped, seconds: Math.round(result.shots.maxMs / 1000) });
  const report = buildReport({
    target: result.discovery.origin,
    startedAt,
    discovery: result.discovery,
    scans: result.loop.scans,
    requestsMade: ctx.throttle.count(),
    run: runInfo(profile, result),
    metrics: result.metrics,
    shots: result.shots.refs,
    legal: result.legal,
    meaning: result.meaning.review,
  });
  if (report.limits.timeLimitHit) log.warn(`Süre sınırı: ${report.quality.scanned}/${report.quality.pageViewportsPlanned} sayfa×görünüm tarandı (kısmi sonuç).`);
  return { report, scannable: result.discovery.homeStatus === 'ok', shots: [...result.shots.files, ...result.meaning.shots] };
};
