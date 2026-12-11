import { classifyKind, normalizePath, pathDepth, type SiteType } from './classify.js';
import { emptyKindCounts, KIND_PRIORITY, kindToTemplate, type CandidateOrigin, type KindedCandidate, type PageKind } from './page-kind.js';
import { kindFromAnchorText } from './page-signals.js';
import { pickRepresentatives } from './select.js';
import type { Platform } from './types.js';

/**
 * Keşif havuzu: ana sayfa linkleri, sitemap URL'leri, atlama sayfaları ve yoklamalar tek yerde, URL başına bir kayıt.
 * Saf veri yapısıdır (tarayıcısız test edilir); her ekleme yeni havuz döndürür.
 */

export interface PoolEntry {
  readonly url: string;
  readonly kind: PageKind;
  readonly strong: boolean;
  readonly via: CandidateOrigin;
  readonly depth: number;
  /** Eklenme sırası (aynı öncelikte kararlı sıralama). */
  readonly order: number;
}

export interface PoolSkips {
  /** robots.txt'in yasakladığı sayfa linki. */
  readonly robots: number;
  /** Dosya/makine ucu (pdf, görsel, feed, wp-json ...). */
  readonly fileType: number;
}

export interface Pool {
  readonly homeUrl: string;
  readonly entries: ReadonlyMap<string, PoolEntry>;
  readonly skipped: PoolSkips;
}

export interface ClassifyContext {
  readonly platform: Platform;
  readonly siteType: SiteType;
  readonly isAllowed: (url: string) => boolean;
}

export interface PoolInput {
  readonly url: URL;
  /** Link metni (varsa): zayıf URL tahmininde tür ipucu. */
  readonly text?: string;
  /** Sayfa açılıp işaretlerle belirlenmiş tür (varsa URL tahmininin yerine geçer). */
  readonly kind?: PageKind;
}

export function emptyPool(homeUrl: string): Pool {
  const home: PoolEntry = { url: homeUrl, kind: 'home', strong: true, via: 'home', depth: 0, order: 0 };
  return { homeUrl, entries: new Map([[homeUrl, home]]), skipped: { robots: 0, fileType: 0 } };
}

const VIA_RANK: Readonly<Record<CandidateOrigin, number>> = { home: 0, link: 1, probe: 2, sitemap: 3 };

/** Aynı URL ikinci kez gelirse: açık desen zayıfı yener; ana sayfadan link sitemap'ten gelmeyi yener (görünür sayfa). */
function merge(old: PoolEntry, next: PoolEntry): PoolEntry {
  const kindSide = next.strong && !old.strong ? next : old;
  const via = VIA_RANK[next.via] < VIA_RANK[old.via] ? next.via : old.via;
  return { ...old, kind: kindSide.kind, strong: kindSide.strong, via };
}

function classifyInput(input: PoolInput, ctx: ClassifyContext): { kind: PageKind | 'skip'; strong: boolean } {
  if (input.kind) return { kind: input.kind, strong: true };
  const base = classifyKind(input.url, ctx.platform, ctx.siteType);
  if (base.kind === 'skip' || base.strong || !input.text) return base;
  const hint = kindFromAnchorText(input.text);
  return hint ? { kind: hint, strong: false } : base;
}

export function addToPool(pool: Pool, inputs: readonly PoolInput[], via: CandidateOrigin, ctx: ClassifyContext): Pool {
  const entries = new Map(pool.entries);
  let robots = pool.skipped.robots;
  let fileType = pool.skipped.fileType;
  for (const input of inputs) {
    const key = input.url.toString();
    const existing = entries.get(key);
    if (existing?.kind === 'home') continue;
    const { kind, strong } = classifyInput(input, ctx);
    if (kind === 'skip') {
      if (!existing) fileType += 1;
      continue;
    }
    if (!existing && !ctx.isAllowed(key)) {
      robots += 1;
      continue;
    }
    const next: PoolEntry = { url: key, kind, strong, via, depth: pathDepth(input.url), order: existing?.order ?? entries.size };
    entries.set(key, existing ? merge(existing, next) : next);
  }
  return { ...pool, entries, skipped: { robots, fileType } };
}

export const entriesOf = (pool: Pool, kind: PageKind): PoolEntry[] => [...pool.entries.values()].filter((e) => e.kind === kind);

export function countByKind(pool: Pool): Record<PageKind, number> {
  const counts = emptyKindCounts();
  for (const e of pool.entries.values()) counts[e.kind] += 1;
  return counts;
}

export const countVia = (pool: Pool, via: CandidateOrigin): number => [...pool.entries.values()].filter((e) => e.via === via).length;

/** Tür içi sıra: açık desen > ana sayfa linki > yoklama > sitemap; sonra sığ yol; sonra eklenme sırası. */
const byImportance = (a: PoolEntry, b: PoolEntry): number =>
  Number(b.strong) - Number(a.strong) || VIA_RANK[a.via] - VIA_RANK[b.via] || a.depth - b.depth || a.order - b.order;

const toCandidate = (e: PoolEntry): KindedCandidate => ({
  url: e.url,
  template: kindToTemplate(e.kind),
  source: e.via === 'home' ? 'home' : e.via === 'probe' ? 'probe' : 'link',
  kind: e.kind,
  via: e.via,
});

/**
 * Tür içi tam sıra: önem sırası (byImportance) + bölüm çeşitliliği (ilk segmente göre dönüşümlü);
 * dil kopyaları (/blog ile /tr/blog: yerel önek atılınca aynı yol) en sona itilir.
 */
function orderedOf(pool: Pool, kind: PageKind): PoolEntry[] {
  const sorted = entriesOf(pool, kind).toSorted(byImportance);
  const seen = new Set<string>();
  const primary: PoolEntry[] = [];
  const copies: PoolEntry[] = [];
  for (const e of sorted) {
    const key = normalizePath(new URL(e.url));
    (seen.has(key) ? copies : primary).push(e);
    seen.add(key);
  }
  const byUrl = new Map(primary.map((e) => [e.url, e]));
  const diverse = pickRepresentatives(primary.map((e) => e.url), primary.length)
    .map((url) => byUrl.get(url))
    .filter((e): e is PoolEntry => e !== undefined);
  return [...diverse, ...copies];
}

/**
 * Havuzdan adaylar, tür önceliği sırasında: önce tür başına en çok `perKind` temsilci; toplam `target`'ın (planın URL kotası)
 * altında kalınırsa kalan kota türler arasında dönüşümlü doldurulur (büyük kotada 41 içerik sayfası 3'te kesilmesin).
 * Plan (plan.ts) bu listeden sayfa kotasına göre tur tur seçer.
 */
export function selectFromPool(pool: Pool, perKind: number, target = 0): KindedCandidate[] {
  const queues = KIND_PRIORITY.map((kind) => (kind === 'home' ? orderedOf(pool, kind).slice(0, 1) : orderedOf(pool, kind)));
  const taken = queues.map((q) => Math.min(q.length, perKind));
  let total = taken.reduce((a, b) => a + b, 0);
  while (total < target && queues.some((q, i) => (taken[i] ?? 0) < q.length)) {
    for (let i = 0; i < queues.length && total < target; i += 1) {
      if ((taken[i] ?? 0) < (queues[i]?.length ?? 0)) {
        taken[i] = (taken[i] ?? 0) + 1;
        total += 1;
      }
    }
  }
  return queues.flatMap((q, i) => q.slice(0, taken[i] ?? 0).map(toCandidate));
}
