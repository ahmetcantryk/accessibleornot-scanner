import type { Budget } from './budget.js';
import { MAX_CONSECUTIVE_BLOCKS, MIN_PAGE_BUDGET_MS } from './config.js';
import { ENGINE_RUNS_NOT_RUN } from './engines.js';
import type { PageCandidate, PageScan, ViewportName } from './types.js';

/**
 * Sayfa×görünüm tarama döngüsü. Tarayıcıdan bağımsızdır (görünüm oturumu enjekte edilir) ki
 * süre sınırı ve devre kesici davranışı tarayıcısız test edilebilsin.
 */

export interface ViewportSession {
  /** null: süre bütçesi sayfa yarıdayken bitti; sayfa rapora girmez. */
  readonly scan: (candidate: PageCandidate) => Promise<PageScan | null>;
  readonly close: () => Promise<void>;
}

export interface ScanLoopDeps {
  readonly openViewport: (viewport: ViewportName) => Promise<ViewportSession>;
  readonly budget: Budget;
  /** Her sayfa×görünüm bittikten sonra (taranmış, engellenmiş, hata ya da atlanmış); o sayfanın taramasıyla. */
  readonly onPage?: (pagesDone: number, pagesTotal: number, url: string, scan: PageScan) => void;
}

export interface ScanLoopResult {
  readonly scans: readonly PageScan[];
  /** Planlanan sayfa×görünüm sayısı. */
  readonly planned: number;
  readonly timeLimitHit: boolean;
  /** Süre sınırı nedeniyle hiç taranmayan sayfa×görünüm sayısı. */
  readonly notScanned: number;
}

export function skippedScan(candidate: PageCandidate, viewport: ViewportName, reason: string): PageScan {
  return {
    url: candidate.url,
    finalUrl: candidate.url,
    title: '',
    template: candidate.template,
    viewport,
    status: 'skipped',
    httpStatus: null,
    error: reason,
    consentBanner: 'none',
    passedRules: 0,
    passedBestPracticeRules: 0,
    incompleteRules: 0,
    engineRuns: ENGINE_RUNS_NOT_RUN,
    violations: [],
    incomplete: [],
    durationMs: 0,
  };
}

const outOfTime = (budget: Budget): boolean => budget.remainingMs() < MIN_PAGE_BUDGET_MS;

export async function runScanLoop(candidates: readonly PageCandidate[], viewports: readonly ViewportName[], deps: ScanLoopDeps): Promise<ScanLoopResult> {
  const planned = candidates.length * viewports.length;
  const scans: PageScan[] = [];
  let consecutiveBlocks = 0;
  let timeLimitHit = false;
  const finish = (): ScanLoopResult => ({ scans, planned, timeLimitHit, notScanned: planned - scans.length });

  for (const viewport of viewports) {
    if (candidates.length === 0) break;
    if (outOfTime(deps.budget)) {
      timeLimitHit = true;
      return finish();
    }
    const session = await deps.openViewport(viewport);
    try {
      for (const candidate of candidates) {
        // Devre kesici: site bizi açıkça engelliyorsa istek göndermeyi sürdürmek saygısızlık ve boşa yük.
        const scan =
          consecutiveBlocks >= MAX_CONSECUTIVE_BLOCKS
            ? skippedScan(candidate, viewport, `Art arda ${MAX_CONSECUTIVE_BLOCKS} engel sonrası tarama durduruldu`)
            : outOfTime(deps.budget)
              ? null
              : await session.scan(candidate);
        if (scan === null) {
          timeLimitHit = true;
          return finish();
        }
        consecutiveBlocks = scan.status === 'blocked' ? consecutiveBlocks + 1 : scan.status === 'skipped' ? consecutiveBlocks : 0;
        scans.push(scan);
        deps.onPage?.(scans.length, planned, candidate.url, scan);
      }
    } finally {
      await session.close();
    }
  }
  return finish();
}
