import { classifyUrlDetailed, normalizePath } from './classify.js';
import { TEMPLATES, type PageCandidate, type Platform, type Template } from './types.js';

/** Aynı site sayılır mı? (www. öneki fark etmez) */
export function isSameSite(url: URL, origin: URL): boolean {
  const strip = (h: string): string => h.replace(/^www\./, '');
  return strip(url.hostname) === strip(origin.hostname);
}

/** Linki karşılaştırılabilir hale getirir: yalnızca http(s), aynı site, hash ve sorgu atılır. */
export function canonicalize(href: string, origin: URL): URL | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!isSameSite(url, origin)) return null;
  return new URL(`${origin.protocol}//${url.host}${url.pathname}`);
}

export type Grouped = Readonly<Record<Template, readonly string[]>>;

export function emptyGroups(): Record<Template, string[]> {
  return Object.fromEntries(TEMPLATES.map((t) => [t, [] as string[]])) as Record<Template, string[]>;
}

export function groupLinks(urls: readonly URL[], platform: Platform, isAllowed: (u: string) => boolean): {
  readonly groups: Grouped;
  readonly disallowed: readonly string[];
} {
  const strong = emptyGroups();
  const weak = emptyGroups();
  const disallowed: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    const { template, strong: isStrong } = classifyUrlDetailed(url, platform);
    if (template === 'skip') continue;
    if (!isAllowed(key)) {
      disallowed.push(key);
      continue;
    }
    (isStrong ? strong : weak)[template].push(key);
  }
  // Açık desenle eşleşenler önce: temsilî seçim ve kategori atlaması önce bunları kullanır.
  return { groups: mergeGroups(strong, weak), disallowed };
}

export function mergeGroups(a: Grouped, b: Grouped): Grouped {
  return Object.fromEntries(
    TEMPLATES.map((t) => [t, [...new Set([...a[t], ...b[t]])]]),
  ) as unknown as Grouped;
}

/** Çeşitlilik için yolun ilk anlamlı segmentine göre round-robin seçim. */
export function pickRepresentatives(urls: readonly string[], max: number): string[] {
  const buckets = new Map<string, string[]>();
  for (const u of urls) {
    const first = normalizePath(new URL(u)).split('/').filter(Boolean)[0] ?? '';
    buckets.set(first, [...(buckets.get(first) ?? []), u]);
  }
  const queues = [...buckets.values()];
  const picked: string[] = [];
  for (let round = 0; picked.length < max && queues.some((q) => q.length > round); round += 1) {
    for (const q of queues) {
      const item = q[round];
      if (item !== undefined && picked.length < max) picked.push(item);
    }
  }
  return picked;
}

export function selectCandidates(groups: Grouped, homeUrl: string, max: number, probed: ReadonlySet<string>): PageCandidate[] {
  return TEMPLATES.flatMap((template) => {
    const pool = template === 'other' ? [homeUrl, ...groups.other.filter((u) => u !== homeUrl)] : groups[template];
    return pickRepresentatives(pool, max).map((url): PageCandidate => ({
      url,
      template,
      source: url === homeUrl ? 'home' : probed.has(url) ? 'probe' : 'link',
    }));
  });
}
