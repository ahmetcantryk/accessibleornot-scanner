/**
 * Anlam kontrolü (2026-12-14): kuralların karar veremediği işler. Kanıtı kod toplar (görsel + alt metin, bağlantı metni,
 * gerçek Tab sırası, metin), kararı Claude verir. Sonuç öneridir: puana girmez, raporda ayrı gösterilir.
 */

export const MEANING_KINDS = ['alt', 'link', 'order', 'text', 'message', 'trap'] as const;
export type MeaningKind = (typeof MEANING_KINDS)[number];
/** Modelin karar verdiği türler; `trap` ölçülür, modele sorulmaz. */
export const JUDGED_KINDS = ['alt', 'link', 'order', 'text', 'message'] as const;
export type JudgedKind = (typeof JUDGED_KINDS)[number];

export interface ImageEvidence {
  readonly id: string;
  readonly selector: string;
  readonly alt: string;
  /** Görselin bağlantı metni, başlığı ya da altyazısı (yakındaki metin). */
  readonly near: string;
  readonly jpeg: Uint8Array;
}
export interface TextEvidence {
  readonly id: string;
  readonly selector: string;
  readonly text: string;
  readonly near: string;
  /** Yalnız bağlantı: gittiği adresin yolu (metni uydurmamak için). */
  readonly href?: string;
}
export interface FocusStop {
  readonly id: string;
  readonly selector: string;
  readonly role: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}
export interface MeaningEvidence {
  readonly url: string;
  readonly lang: string;
  readonly title: string;
  readonly images: readonly ImageEvidence[];
  readonly links: readonly TextEvidence[];
  readonly texts: readonly TextEvidence[];
  readonly messages: readonly TextEvidence[];
  readonly focus: readonly FocusStop[];
  /** Klavye tuzağı: odağın çıkamadığı durak; yoksa null. */
  readonly trap: FocusStop | null;
}

export interface MeaningItem {
  readonly kind: MeaningKind;
  readonly selector: string;
  /** Sayfadaki metin: alt metin, bağlantı adı, cümle ya da durağın adı. */
  readonly evidence: string;
  readonly problemTr: string;
  readonly problemEn: string;
  readonly fixTr: string;
  readonly fixEn: string;
  /** Görselin kırpması (yalnız alt). */
  readonly shotKey: string | null;
}

/** complete: bitti · disabled: kapalı ya da aylık sınır doldu · skipped: süre/hata, tarama etkilenmez. */
export type MeaningStatus = 'complete' | 'disabled' | 'skipped';
export interface MeaningReview {
  readonly status: MeaningStatus;
  readonly model: string | null;
  readonly costUsd: number;
  /** Bakılan öğe sayısı (görsel, bağlantı, durak, metin). */
  readonly checked: number;
  readonly items: readonly MeaningItem[];
  readonly note: string | null;
}

export const disabledReview = (note: string): MeaningReview => ({ status: 'disabled', model: null, costUsd: 0, checked: 0, items: [], note });
