import type { Page } from 'playwright';
import { errorMessage, log } from '../log.js';
import type { ShotFile } from '../shot-math.js';
import { claudeClient, forgetIdentity } from './auth.js';
import { collectEvidence } from './collect.js';
import { judge } from './judge.js';
import { disabledReview, type MeaningEvidence, type MeaningReview } from './types.js';

/**
 * Tarama akışındaki anlam kontrolü: ana sayfa taranırken kanıt alınır, Claude hız ölçümüyle aynı anda düşünür (taramayı
 * uzatmaz). Hiçbir hata taramayı düşürmez; süre dolunca istek kesilir ve o ana kadarki maliyet yine kaydedilir.
 */

export const COLLECT_MAX_MS = 10_000;
/** İki isteğin toplam üst sınırı. */
export const JUDGE_MAX_MS = 60_000;
/** Tarama bittikten sonra en çok bu kadar beklenir: runner'ın site payının (SITE_GRACE_MS, 45 sn) altında kalmalı. */
export const RESULT_WAIT_MS = 20_000;

export interface MeaningOutcome {
  readonly review: MeaningReview;
  readonly shots: readonly ShotFile[];
}
export type Judge = (evidence: MeaningEvidence, signal: AbortSignal) => Promise<MeaningReview>;

export const defaultJudge: Judge = async (evidence, signal) => {
  try {
    const client = await claudeClient();
    return client ? await judge(evidence, { client, signal, model: process.env.AI_REVIEW_MODEL?.trim() || undefined }) : disabledReview('Claude erişimi yok');
  } finally {
    await forgetIdentity().catch(() => undefined);
  }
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

export function startMeaning(enabled: boolean, ask: Judge = defaultJudge, collect: (page: Page, signal: AbortSignal) => Promise<MeaningEvidence> = collectEvidence): MeaningRun {
  let pending: Promise<MeaningOutcome> | null = null;
  const stop = new AbortController();
  const settled = async (): Promise<MeaningOutcome> =>
    enabled ? ((await pending) ?? skipped('Ana sayfa taranamadı')) : { review: disabledReview('Kapalı'), shots: [] };
  return {
    onHome: async (page) => {
      if (!enabled || pending) return;
      try {
        const evidence = await within(collect(page, AbortSignal.timeout(COLLECT_MAX_MS)), COLLECT_MAX_MS + 1_000);
        pending = ask(evidence, AbortSignal.any([stop.signal, AbortSignal.timeout(JUDGE_MAX_MS)])).then(
          (review) => ({ review, shots: altShots(review, evidence) }),
          (err: unknown) => skipped(errorMessage(err).slice(0, 120)),
        );
      } catch (err) {
        log.warn(`[anlam] kanıt toplanamadı: ${errorMessage(err)}`);
        pending = Promise.resolve(skipped('Kanıt toplanamadı'));
      }
    },
    result: async () => {
      const timer = setTimeout(() => stop.abort(), RESULT_WAIT_MS);
      const out = await settled().finally(() => clearTimeout(timer));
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
