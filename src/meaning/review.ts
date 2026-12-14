import type { Page } from 'playwright';
import { errorMessage, log } from '../log.js';
import type { ShotFile } from '../shot-math.js';
import { claudeClient } from './auth.js';
import { collectEvidence } from './collect.js';
import { judge } from './judge.js';
import { disabledReview, type MeaningEvidence, type MeaningReview } from './types.js';

/**
 * Tarama akışındaki anlam kontrolü: ana sayfa taranırken kanıt alınır, Claude hız ölçümüyle aynı anda düşünür (taramayı
 * uzatmaz). Hiçbir hata taramayı düşürmez.
 */

export const COLLECT_MAX_MS = 10_000;
/** İki isteğin toplam üst sınırı; aşılırsa sonuç beklenmez. */
export const JUDGE_MAX_MS = 75_000;

export interface MeaningOutcome {
  readonly review: MeaningReview;
  readonly shots: readonly ShotFile[];
}
export type Judge = (evidence: MeaningEvidence) => Promise<MeaningReview>;

export const defaultJudge: Judge = async (evidence) => {
  const client = await claudeClient();
  return client ? judge(evidence, { client, model: process.env.AI_REVIEW_MODEL?.trim() || undefined }) : disabledReview('Claude erişimi yok');
};

const skipped = (note: string): MeaningOutcome => ({ review: { ...disabledReview(note), status: 'skipped' }, shots: [] });

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('süre sınırı')), ms);
  });
  return Promise.race([work, cap]).finally(() => clearTimeout(timer));
}

export interface MeaningRun {
  /** Ana sayfa taranınca çağrılır; yalnız kanıt toplama süresince bekletir. */
  readonly onHome: (page: Page) => Promise<void>;
  readonly result: () => Promise<MeaningOutcome>;
}

export function startMeaning(enabled: boolean, ask: Judge = defaultJudge, collect: (page: Page) => Promise<MeaningEvidence> = collectEvidence): MeaningRun {
  let pending: Promise<MeaningOutcome> | null = null;
  return {
    onHome: async (page) => {
      if (!enabled || pending) return;
      try {
        const evidence = await within(collect(page), COLLECT_MAX_MS);
        pending = within(ask(evidence), JUDGE_MAX_MS).then(
          (review) => ({ review, shots: altShots(review, evidence) }),
          (err: unknown) => skipped(errorMessage(err).slice(0, 120)),
        );
      } catch (err) {
        log.warn(`[anlam] kanıt toplanamadı: ${errorMessage(err)}`);
        pending = Promise.resolve(skipped('Kanıt toplanamadı'));
      }
    },
    result: async () => {
      const out = enabled ? await (pending ?? skipped('Ana sayfa taranamadı')) : { review: disabledReview('Kapalı'), shots: [] };
      const r = out.review;
      if (enabled) log.info(`[anlam] ${r.status}${r.note ? ` (${r.note})` : ''}: ${r.checked} öğe, ${r.items.length} bulgu, $${r.costUsd}`);
      return out;
    },
  };
}

/** Alt metin bulgularının görselleri: modele giden kırpmanın aynısı. */
function altShots(review: MeaningReview, evidence: MeaningEvidence): ShotFile[] {
  return review.items.flatMap((item): ShotFile[] => {
    const image = item.shotKey ? evidence.images.find((i) => i.selector === item.selector) : undefined;
    return item.shotKey && image ? [{ name: item.shotKey, contentType: 'image/jpeg', bytes: image.jpeg }] : [];
  });
}
