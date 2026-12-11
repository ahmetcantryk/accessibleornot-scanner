import { KIND_PRIORITY, kindOf, PAGE_KINDS, QUICK_KIND_PRIORITY, type PageKind } from './page-kind.js';
import type { PageCandidate, Template } from './types.js';

/**
 * Taranacak sayfa planı. Sıralama bilinçlidir: süre sınırı planın kuyruğunu keser, bu yüzden
 *   1. tur: ana sayfa, sonra her türden (şablondan) birer sayfa, önem sırasıyla (KIND_PRIORITY),
 *   2+. turlar: kalan bütçe yine önem sırasıyla, türler arasında dönüşümlü (çeşitlilik korunur).
 * Tür içi sıra keşiften gelir (açık desen > görünür link > sitemap; sığ yol önce; bölüm çeşitliliği).
 * Sayfa kotası (SCAN_MAX_PAGES, sayfa×görünüm) dışarıdan gelir.
 */

/** Şablon (rapor sözleşmesi) sırası; metrik hedef seçimi (metrics.ts) bunu kullanır. */
export const PLAN_TEMPLATE_ORDER: readonly Template[] = ['product', 'category', 'cart', 'checkout', 'account', 'other'];
/** Hızlı modda ek sayfa seçiminde şablon önceliği (ziyaretçinin en çok gördüğü sayfalar önce). Geriye uyumluluk için korunur. */
export const QUICK_TEMPLATE_PRIORITY: readonly Template[] = ['product', 'category', 'cart', 'checkout', 'account'];

/** Ana sayfa önce; sonra türler arasında tur tur, her turda önem sırasıyla. Aynı URL bir kez. */
export function roundRobinByTemplate(candidates: readonly PageCandidate[]): PageCandidate[] {
  const unique = [...new Map(candidates.map((c) => [c.url, c])).values()];
  const queues = KIND_PRIORITY.map((k) => unique.filter((c) => kindOf(c) === k));
  const longest = Math.max(0, ...queues.map((q) => q.length));
  const ordered: PageCandidate[] = [];
  for (let round = 0; round < longest; round += 1) {
    for (const q of queues) {
      const item = q[round];
      if (item) ordered.push(item);
    }
  }
  return ordered;
}

export interface PlanKindCoverage {
  readonly candidates: number;
  readonly selected: number;
}

/** Plan aşamasının kapsam katkısı: tür başına aday/seçilen ve sayfa kotası yüzünden dışarıda kalan. */
export interface PlanCoverage {
  readonly candidates: number;
  readonly selected: number;
  readonly byTemplate: Readonly<Partial<Record<PageKind, PlanKindCoverage>>>;
  readonly skippedReason: Readonly<Record<string, number>>;
}

export interface PagePlan {
  readonly candidates: readonly PageCandidate[];
  /** Sınır uygulanmadan önceki aday (URL) sayısı. */
  readonly candidatesBeforeCap: number;
  /** Sayfa sınırı aday listesini kırptı mı. */
  readonly pageLimitHit: boolean;
  /** Tür bazında aday/seçilen; rapordaki `coverage` bunun ve keşif taslağının birleşimidir (coverage.ts). */
  readonly coverage?: PlanCoverage;
}

function planCoverage(all: readonly PageCandidate[], picked: readonly PageCandidate[]): PlanCoverage {
  const byTemplate: Partial<Record<PageKind, PlanKindCoverage>> = {};
  for (const kind of PAGE_KINDS) {
    const candidates = all.filter((c) => kindOf(c) === kind).length;
    if (candidates > 0) byTemplate[kind] = { candidates, selected: picked.filter((c) => kindOf(c) === kind).length };
  }
  const pageLimit = all.length - picked.length;
  return { candidates: all.length, selected: picked.length, byTemplate, skippedReason: pageLimit > 0 ? { pageLimit } : {} };
}

/** Sayfa×görünüm sayısı `maxPages`'i aşmayacak şekilde adayları kırpar (tur sırası korunur). */
export function planPages(candidates: readonly PageCandidate[], viewportCount: number, maxPages: number): PagePlan {
  const ordered = roundRobinByTemplate(candidates);
  const maxCandidates = Math.max(1, Math.floor(maxPages / Math.max(1, viewportCount)));
  const picked = ordered.slice(0, maxCandidates);
  return {
    candidates: picked,
    candidatesBeforeCap: ordered.length,
    pageLimitHit: ordered.length > maxCandidates,
    coverage: planCoverage(ordered, picked),
  };
}

/**
 * Hızlı mod: ana sayfa + farklı türlerden en fazla `extra` sayfa (önem sırasıyla: ürün, kategori, sepet, ödeme, giriş,
 * form, arama, liste, içerik ...); yetmezse aynı türden tamamlanır. Tanımsız "diğer" ve yasal metinler seçilmez.
 */
export function selectQuick(candidates: readonly PageCandidate[], extra: number): PageCandidate[] {
  const home = candidates.find((c) => kindOf(c) === 'home');
  const pool = QUICK_KIND_PRIORITY.flatMap((k) => candidates.filter((c) => kindOf(c) === k));
  const firstOfEach = QUICK_KIND_PRIORITY.map((k) => pool.find((c) => kindOf(c) === k)).filter((c): c is PageCandidate => c !== undefined);
  const picked = firstOfEach.slice(0, extra);
  const fill = pool.filter((c) => !picked.includes(c)).slice(0, Math.max(0, extra - picked.length));
  return [...(home ? [home] : []), ...picked, ...fill];
}
