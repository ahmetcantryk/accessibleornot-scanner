import { IMPACT_WEIGHT } from './config.js';
import { errorMessage, log } from './log.js';
import { isScored } from './priority.js';
import {
  createShotBudget,
  EMPTY_REPORT_SHOTS,
  findingShotName,
  homeShotName,
  MAX_SHOT_BYTES,
  type ReportShots,
  type ShotFile,
  type ShotsProfile,
} from './shot-math.js';
import type { RuleViolation, ViewportName } from './types.js';

/**
 * Site başına görsel kanıt toplayıcısı. Tarayıcıdan bağımsızdır (çekim işlevleri enjekte edilir) ki
 * süre sınırı ve hızlı mod sınırı tarayıcısız test edilebilsin. Sıra: ana sayfa görüntüsü, sonra bulgu kırpmaları
 * (etkiye göre). Görüntü hatası taramayı asla bozmaz; süre biterse kalan görüntüler atlanır ve sayılır.
 */

export interface Capturer<P> {
  /** Ana sayfanın tam sayfa görüntüsü (bağlamın kendi görünüm alanında). */
  readonly home: (page: P, viewport: ViewportName, timeoutMs: number) => Promise<Uint8Array | null>;
  /** Hızlı mod: mobil bağlam yok; masaüstü sayfası geçici olarak mobil genişliğe indirilip çekilir. */
  readonly homeResized: (page: P, viewport: ViewportName, timeoutMs: number) => Promise<Uint8Array | null>;
  /** Bulgu kırpması: ilk görünür örnek ortada, örnekler kırmızı çerçeveli; hiçbiri görünmüyorsa null. */
  readonly crop: (page: P, selectors: readonly string[], timeoutMs: number) => Promise<Uint8Array | null>;
}

export interface PageShotInput {
  readonly isHome: boolean;
  readonly viewport: ViewportName;
  readonly violations: readonly RuleViolation[];
}

export interface ShotRefs extends ReportShots {
  /** ruleId -> görüntü adı. */
  readonly findings: Readonly<Record<string, string>>;
}

export interface ShotsResult {
  readonly files: readonly ShotFile[];
  readonly refs: ShotRefs;
  /** Süre sınırı nedeniyle alınmayan görüntü sayısı (ad başına bir kez). */
  readonly skipped: number;
  readonly spentMs: number;
  readonly maxMs: number;
}

export interface ShotCollector<P> {
  readonly afterPage: (page: P, input: PageShotInput) => Promise<void>;
  readonly result: () => ShotsResult;
}

export interface ShotCollectorOptions<P> {
  readonly profile: ShotsProfile;
  /** Taramanın görünümleri; mobil yoksa (hızlı mod) mobil ana sayfa görüntüsü yeniden boyutlandırmayla alınır. */
  readonly viewports: readonly ViewportName[];
  readonly capturer: Capturer<P>;
  readonly now?: () => number;
  /** Site tarama bütçesinin kalanı; görüntü işi bunu da aşmaz. */
  readonly siteRemainingMs?: () => number;
}

interface Task<P> {
  readonly name: string;
  readonly kind: 'home' | 'finding';
  readonly ruleId: string | null;
  readonly run: (page: P, timeoutMs: number) => Promise<Uint8Array | null>;
}

const IMPACT_ORDER = (v: RuleViolation): number => -IMPACT_WEIGHT[v.impact];

class ShotTimeoutError extends Error {}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ShotTimeoutError('görüntü süre sınırı')), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function createShotCollector<P>(options: ShotCollectorOptions<P>): ShotCollector<P> {
  const now = options.now ?? Date.now;
  const budget = createShotBudget(options.profile.maxMs);
  const files = new Map<string, ShotFile>();
  const findingNames = new Map<string, string>();
  const skipped = new Set<string>();
  const { capturer } = options;

  const homeTasks = (input: PageShotInput): Task<P>[] => {
    if (!input.isHome) return [];
    const own: Task<P>[] = files.has(homeShotName(input.viewport))
      ? []
      : [{ name: homeShotName(input.viewport), kind: 'home', ruleId: null, run: (page, ms) => capturer.home(page, input.viewport, ms) }];
    const needsResized = input.viewport === 'desktop' && !options.viewports.includes('mobile') && !files.has(homeShotName('mobile'));
    const resized: Task<P>[] = needsResized
      ? [{ name: homeShotName('mobile'), kind: 'home', ruleId: null, run: (page, ms) => capturer.homeResized(page, 'mobile', ms) }]
      : [];
    return [...own, ...resized];
  };

  const findingTasks = (input: PageShotInput): Task<P>[] => {
    if (findingNames.size >= options.profile.maxFindingShots) return [];
    return input.violations
      .filter((v) => isScored(v) && !findingNames.has(v.ruleId) && v.samples.some((s) => s.target !== ''))
      .toSorted((a, b) => IMPACT_ORDER(a) - IMPACT_ORDER(b))
      .flatMap((v): Task<P>[] => {
        const name = findingShotName(v.ruleId);
        const selectors = v.samples.map((s) => s.target).filter((t) => t !== '');
        return name ? [{ name, kind: 'finding', ruleId: v.ruleId, run: (page, ms) => capturer.crop(page, selectors, ms) }] : [];
      });
    // Kırpılamayan öğe (gizli, seçici eşleşmiyor) yer kaplamaz: sınır runTask'ta başarılı görüntüyle sayılır.
  };

  const runTask = async (page: P, task: Task<P>): Promise<void> => {
    if (task.kind === 'finding' && findingNames.size >= options.profile.maxFindingShots) return;
    const limit = Math.min(budget.remainingMs(), options.siteRemainingMs?.() ?? Number.POSITIVE_INFINITY);
    if (budget.exhausted() || limit <= 0) {
      skipped.add(task.name);
      return;
    }
    const started = now();
    const bytes = await within(task.run(page, limit), limit).catch((err: unknown) => {
      if (!(err instanceof ShotTimeoutError)) log.warn(`[shots] ${task.name} alınamadı: ${errorMessage(err).split('\n')[0]}`);
      return null;
    });
    budget.spend(now() - started);
    if (bytes === null || bytes.byteLength === 0 || bytes.byteLength > MAX_SHOT_BYTES) {
      // Süre bu denemede bittiyse (Playwright zaman aşımı dahil) görüntü süre yüzünden atlanmış sayılır.
      if (budget.exhausted()) skipped.add(task.name);
      return;
    }
    files.set(task.name, { name: task.name, contentType: 'image/jpeg', bytes });
    skipped.delete(task.name);
    if (task.ruleId) findingNames.set(task.ruleId, task.name);
  };

  const afterPage = async (page: P, input: PageShotInput): Promise<void> => {
    if (options.profile.maxMs <= 0) return;
    for (const task of [...homeTasks(input), ...findingTasks(input)]) await runTask(page, task);
  };

  const result = (): ShotsResult => {
    const has = (name: string): string | null => (files.has(name) ? name : null);
    return {
      files: [...files.values()],
      refs: {
        home: { desktop: has(homeShotName('desktop')), mobile: has(homeShotName('mobile')) },
        findings: Object.fromEntries(findingNames),
      },
      skipped: [...skipped].filter((n) => !files.has(n)).length,
      spentMs: budget.spentMs(),
      maxMs: options.profile.maxMs,
    };
  };

  return { afterPage, result };
}

export const EMPTY_SHOTS_RESULT: ShotsResult = { files: [], refs: { ...EMPTY_REPORT_SHOTS, findings: {} }, skipped: 0, spentMs: 0, maxMs: 0 };
