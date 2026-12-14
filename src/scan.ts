import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { AxeBuilder } from '@axe-core/playwright';
import type { Browser, Page } from 'playwright';
import type { AxeResults, Result } from 'axe-core';
import { AXE_TAGS, IBM_PAGE_MAX_MS, MAX_NODE_SAMPLES, MAX_XPATH_RESOLVE_NODES, PAGE_LOAD_MAX_MS } from './config.js';
import type { Budget } from './budget.js';
import { createContext } from './browser.js';
import { dismissConsent, type ConsentOutcome } from './consent.js';
import { mergeEngineFindings, type AxeViolationWithPaths } from './engine-merge.js';
import { DEFAULT_ENGINES, ENGINE_RUNS_NOT_RUN, ibmRunOf, type EngineName } from './engines.js';
import { resolveAxeXPaths, runIbm } from './ibm.js';
import { ibmMetadata } from './ibm-rules.js';
import { errorMessage, log } from './log.js';
import { loadPage } from './page-load.js';
import { pageTimingNote, scanTiming, timedThrottle, withShotsTiming, type ScanMarks } from './page-timing.js';
import type { Throttle } from './politeness.js';
import { runScanLoop, type ScanLoopDeps, type ScanLoopResult, type ViewportSession } from './scan-loop.js';
import type { ShotCollector } from './shot-collector.js';
import type { EngineRuns, IbmRun, Impact, IncompleteRule, PageCandidate, PageScan, RuleViolation, ViewportName } from './types.js';
import { ruleCategory, wcagCriteriaFromTags } from './wcag.js';

/** Taranamayan sayfa için boş axe sonucu alanları. */
const EMPTY_RESULTS = { passedRules: 0, passedBestPracticeRules: 0, incompleteRules: 0, violations: [], incomplete: [], engineRuns: ENGINE_RUNS_NOT_RUN } as const;

const IMPACTS: ReadonlySet<string> = new Set(['critical', 'serious', 'moderate', 'minor']);

function toImpact(value: string | null | undefined): Impact {
  return value && IMPACTS.has(value) ? (value as Impact) : 'moderate';
}

/** axe sonucu -> sayfa ihlali. IBM birleştirmesi öncesi motor alanları: yalnız axe; WCAG kuralı skora girer. */
export function toViolation(result: Result): RuleViolation {
  const category = ruleCategory(result.tags);
  return {
    ruleId: result.id,
    engineRuleId: result.id,
    engines: ['axe'],
    confirmedBy: 1,
    confirmedNodes: 0,
    scoreEligible: category === 'wcag',
    impact: toImpact(result.impact),
    category,
    help: result.help,
    description: result.description,
    helpUrl: result.helpUrl,
    wcag: wcagCriteriaFromTags(result.tags),
    nodeCount: result.nodes.length,
    samples: result.nodes.slice(0, MAX_NODE_SAMPLES).map((n) => ({
      target: n.target.map(String).join(' '),
      html: n.html.slice(0, 200),
      failureSummary: (n.failureSummary ?? '').slice(0, 300),
    })),
  };
}

export function toIncomplete(result: Result): IncompleteRule {
  return {
    ruleId: result.id,
    impact: toImpact(result.impact),
    category: ruleCategory(result.tags),
    help: result.help,
    nodeCount: result.nodes.length,
    samples: result.nodes.slice(0, MAX_NODE_SAMPLES).map((n) => ({ target: n.target.map(String).join(' '), html: n.html.slice(0, 200) })),
  };
}

/** Geçen kuralları kategoriye göre sayar: WCAG geçişleri skor paydasıdır, best-practice bilgi amaçlıdır. */
export function countPasses(passes: readonly Result[]): { wcag: number; bestPractice: number } {
  const wcag = passes.filter((p) => ruleCategory(p.tags) === 'wcag').length;
  return { wcag, bestPractice: passes.length - wcag };
}

const require = createRequire(import.meta.url);
/** Kendi axe-core bağımlılığımız (4.14) açıkça enjekte edilir; adaptörün iç sürümüne bırakılmaz. */
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

async function runAxe(page: Page): Promise<AxeResults> {
  return new AxeBuilder({ page, axeSource: AXE_SOURCE }).withTags(AXE_TAGS).analyze();
}
class EngineTimeoutError extends Error {}

/** Motor çalışmasını süreyle sınırlar; süre biterse EngineTimeoutError (sayfa bağlamı sonra kapatılır). */
function within<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new EngineTimeoutError(`${label} süre sınırına takıldı`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** axe düğüm hedefi -> tek parçalı CSS seçici; gölge DOM / çerçeve hedefi boş dizi (XPath'e çevrilmez). */
const plainTarget = (target: readonly unknown[]): string[] => (target.length === 1 && typeof target[0] === 'string' ? [target[0]] : []);

/** axe ihlallerinin tüm düğümleri için XPath (en çok MAX_XPATH_RESOLVE_NODES düğüm; fazlası birleştirilmez). */
async function axeWithPaths(page: Page, violations: readonly Result[]): Promise<AxeViolationWithPaths[]> {
  const targets = violations.flatMap((r) => r.nodes.map((n) => plainTarget(n.target))).slice(0, MAX_XPATH_RESOLVE_NODES);
  const xpaths = await resolveAxeXPaths(page, targets);
  const offsets = violations.reduce<number[]>((acc, r) => [...acc, (acc.at(-1) ?? 0) + r.nodes.length], [0]);
  return violations.map((r, i) => ({ violation: toViolation(r), xpaths: xpaths.slice(offsets[i], (offsets[i] ?? 0) + r.nodes.length) }));
}

interface EngineOutcome {
  readonly violations: readonly RuleViolation[];
  readonly ibm: IbmRun;
}

/**
 * İkinci motor (IBM): axe'den sonra, aynı sayfada. Süre bütçesine dahil (sayfa başına en çok IBM_PAGE_MAX_MS ve kalan site bütçesi).
 * IBM hatası ya da süre aşımı sayfayı düşürmez: axe sonucu tek başına kalır, durum engineRuns.ibm'de.
 */
async function withSecondEngine(page: Page, axe: AxeResults, engines: readonly EngineName[], budget: Budget): Promise<EngineOutcome> {
  const axeOnly = (): RuleViolation[] => axe.violations.map(toViolation);
  if (!engines.includes('ibm')) return { violations: axeOnly(), ibm: ibmRunOf('disabled') };
  const started = Date.now();
  const limit = budget.cap(IBM_PAGE_MAX_MS);
  if (limit <= 0) return { violations: axeOnly(), ibm: ibmRunOf('skipped') };
  try {
    const work = (async () => {
      const ibm = await runIbm(page);
      const axePaths = await axeWithPaths(page, axe.violations);
      return { ibm, axePaths };
    })();
    const { ibm, axePaths } = await within(work, limit, 'IBM');
    const merged = mergeEngineFindings(axePaths, ibm.issues, ibmMetadata());
    const s = merged.stats;
    return {
      violations: merged.violations,
      ibm: { status: 'ok', durationMs: Date.now() - started, issues: ibm.total, nonWcag: s.nonWcag, confirmed: s.confirmed, ibmOnlyNodes: s.ibmOnlyNodes, error: null },
    };
  } catch (err) {
    const timedOut = err instanceof EngineTimeoutError;
    if (!timedOut) log.warn(`IBM motoru hata verdi (axe sonucu korunur): ${errorMessage(err)}`);
    return { violations: axeOnly(), ibm: ibmRunOf(timedOut ? 'timeout' : 'error', Date.now() - started, timedOut ? null : errorMessage(err).slice(0, 300)) };
  }
}

/** null: site süre bütçesi bu sayfa sürerken bitti (sayfa rapora girmez, kısmi sonuç işaretlenir). */
async function scanOne(page: Page, candidate: PageCandidate, viewport: ViewportName, throttle: Throttle, budget: Budget, engines: readonly EngineName[]): Promise<PageScan | null> {
  const started = Date.now();
  let waitMs = 0;
  const measuredThrottle = timedThrottle(throttle, (ms) => {
    waitMs += ms;
  });
  const outcome = await loadPage(page, candidate.url, measuredThrottle, budget.cap(PAGE_LOAD_MAX_MS));
  const loadedAt = Date.now();
  if (!outcome.ok && budget.expired()) return null;
  const consentStarted = Date.now();
  const title = (await page.title().catch(() => '')).slice(0, 160);
  const base = { url: candidate.url, template: candidate.template, viewport, title };
  /** durationMs ve süre kırılımı aynı andan (page-timing.ts scanTiming; görüntü süresi sonra eklenir). */
  const finish = (phases: Pick<ScanMarks, 'consentMs' | 'axeMs' | 'ibmMs'>): Pick<PageScan, 'durationMs' | 'timing'> =>
    scanTiming({ startedAt: started, loadedAt, finishedAt: Date.now(), waitMs, ...phases });
  if (!outcome.ok) {
    return {
      ...base,
      finalUrl: outcome.finalUrl,
      status: outcome.blocked ? 'blocked' : 'error',
      httpStatus: outcome.httpStatus,
      error: outcome.error,
      consentBanner: 'none',
      ...EMPTY_RESULTS,
      ...finish({ consentMs: Date.now() - consentStarted }),
    };
  }
  const consentBanner: ConsentOutcome = await dismissConsent(page);
  const consentMs = Date.now() - consentStarted;
  try {
    const axeStarted = Date.now();
    const results = await within(runAxe(page), Math.max(1, budget.remainingMs()), 'axe');
    const axeMs = Date.now() - axeStarted;
    const second = await withSecondEngine(page, results, engines, budget);
    const passed = countPasses(results.passes);
    return {
      ...base,
      finalUrl: outcome.finalUrl,
      status: 'scanned',
      httpStatus: outcome.httpStatus,
      error: null,
      consentBanner,
      passedRules: passed.wcag,
      passedBestPracticeRules: passed.bestPractice,
      incompleteRules: results.incomplete.length,
      violations: second.violations,
      incomplete: results.incomplete.map(toIncomplete),
      engineRuns: { axeMs, ibm: second.ibm },
      ...finish({ consentMs, axeMs, ibmMs: second.ibm.durationMs }),
    };
  } catch (err) {
    if (err instanceof EngineTimeoutError) return null;
    return {
      ...base,
      finalUrl: outcome.finalUrl,
      status: 'error',
      httpStatus: outcome.httpStatus,
      error: `axe hatası: ${errorMessage(err)}`,
      consentBanner,
      ...EMPTY_RESULTS,
      ...finish({ consentMs }),
    };
  }
}

export interface ScanPagesOptions {
  readonly viewports: readonly ViewportName[];
  readonly budget: Budget;
  readonly onPage?: ScanLoopDeps['onPage'];
  /** Varsayılan: axe + ibm (SCAN_ENGINES). */
  readonly engines?: readonly EngineName[];
  /** Görsel kanıt toplayıcısı; yoksa ekran görüntüsü alınmaz (görseller de hep engelli kalır). */
  readonly shots?: ShotCollector<Page> | null;
  /** Masaüstü ana sayfa tarandıktan sonra, görseller yüklüyken (anlam kontrolünün kanıtı). Taramayı düşürmez. */
  readonly onHome?: (page: Page) => Promise<void>;
}

/** Taranan sayfadan görüntü: hata taramayı bozmaz. */
async function collectShots(shots: ShotCollector<Page>, page: Page, candidate: PageCandidate, scan: PageScan): Promise<void> {
  if (scan.status !== 'scanned') return;
  await shots
    .afterPage(page, { isHome: candidate.source === 'home', viewport: scan.viewport, violations: scan.violations })
    .catch((err: unknown) => log.warn(`[shots] ${candidate.url}: ${errorMessage(err)}`));
}

const ibmNote = (runs: EngineRuns): string => {
  const i = runs.ibm;
  if (i.status === 'ok') return ` (axe ${runs.axeMs} ms, IBM ${i.durationMs} ms: ${i.confirmed} doğrulama, ${i.ibmOnlyNodes} IBM'e özgü öğe)`;
  return i.status === 'disabled' || i.status === 'skipped' ? '' : ` (IBM ${i.status})`;
};

/**
 * Her görüntü alanı için ayrı bağlam açar (çerez onayı bağlam içinde kalıcıdır) ve adayları sırayla tarar.
 * Sıralı çalışma bilinçlidir: hız sınırı paralellikten önemlidir. Süre bütçesi bitince kısmi sonuç döner.
 */
export async function scanPages(browser: Browser, candidates: readonly PageCandidate[], throttle: Throttle, options: ScanPagesOptions): Promise<ScanLoopResult> {
  const shots = options.shots ?? null;
  const scanWithShots = async (page: Page, candidate: PageCandidate, viewport: ViewportName, state: { imagesAllowed: boolean }): Promise<PageScan | null> => {
    state.imagesAllowed = shots !== null;
    try {
      const scan = await scanOne(page, candidate, viewport, throttle, options.budget, options.engines ?? DEFAULT_ENGINES);
      // Görüntü yalnız taranan sayfada alınır; süresi de yalnız ona eklenir.
      if (!scan || !shots || scan.status !== 'scanned') return scan;
      const shotsStarted = Date.now();
      await collectShots(shots, page, candidate, scan);
      if (candidate.source === 'home' && viewport === 'desktop') await options.onHome?.(page);
      return withShotsTiming(scan, Date.now() - shotsStarted);
    } finally {
      state.imagesAllowed = false;
    }
  };
  const openViewport = async (viewport: ViewportName): Promise<ViewportSession> => {
    // Görseller yalnız ekran görüntüsü alınacaksa yüklenir: bulgu kırpması görselsiz sayfada yanıltıcı olur.
    const state = { imagesAllowed: false };
    const context = await createContext(browser, viewport, { allowImages: () => state.imagesAllowed });
    const page = await context.newPage();
    return {
      scan: async (candidate) => {
        const scan = await scanWithShots(page, candidate, viewport, state);
        if (scan) log.info(`[${viewport}] ${candidate.template.padEnd(8)} ${scan.status.padEnd(7)} ${scan.violations.length} kural ihlali${ibmNote(scan.engineRuns)}${pageTimingNote(scan.timing)}  ${candidate.url}${scan.error ? `  (${scan.error})` : ''}`);
        else log.warn(`[${viewport}] süre sınırı: ${candidate.url} tamamlanamadı`);
        return scan;
      },
      close: () => context.close().catch((err: unknown) => log.warn(`Bağlam kapatılamadı: ${errorMessage(err)}`)),
    };
  };
  return runScanLoop(candidates, options.viewports, { openViewport, budget: options.budget, onPage: options.onPage });
}
