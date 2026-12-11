/**
 * Araştırma listesi biçimi (research/lists/<ad>.txt): satır başına bir URL; '#' ile başlayan satırlar yorum.
 * Yönerge: "# pages: home" (varsayılan, yalnız ana sayfa) ya da "# pages: full" (tarayıcının şablon keşfi).
 */

export type PagesDirective = 'home' | 'full';

export interface ResearchList {
  readonly urls: readonly string[];
  readonly pages: PagesDirective;
}

export function parseResearchList(text: string): ResearchList {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const directive = lines.map((l) => /^#\s*pages\s*:\s*(home|full)\s*$/i.exec(l)?.[1]?.toLowerCase()).find((v) => v !== undefined);
  const urls = [...new Set(lines.filter((l) => l !== '' && !l.startsWith('#')))];
  for (const u of urls) {
    const parsed = URL.canParse(u) ? new URL(u) : null;
    if (!parsed || parsed.protocol !== 'https:') throw new Error(`Listede geçersiz ya da HTTPS olmayan URL: ${u}`);
  }
  return { urls, pages: directive === 'full' ? 'full' : 'home' };
}

/** Dengeli parça: sıra numarası mod parça sayısı (round-robin); her URL tam bir parçada. */
export function shardOf<T>(items: readonly T[], shard: number, shards: number): T[] {
  if (!Number.isInteger(shards) || shards < 1) throw new Error('shards >= 1 olmalı');
  if (!Number.isInteger(shard) || shard < 0 || shard >= shards) throw new Error(`shard 0..${shards - 1} aralığında olmalı`);
  return items.filter((_, i) => i % shards === shard);
}

/** Dosya adı için host (yol ayırıcıları ve özel karakterler atılır). */
export const fileKey = (url: string): string => new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '_');
