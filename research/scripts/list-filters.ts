import { createHash } from 'node:crypto';

/**
 * Araştırma listesi örneklemesinin saf (ağsız) kuralları: tekrarlanabilir sıra, kategori dışlama sezgileri,
 * marka tekilleştirme ve dil tespiti. build-list.ts bunları ağ ön denetimiyle birleştirir.
 */

/** AB'nin 24 resmi dili + İngilizce (en zaten dahil). BCP 47 birincil alt etiket. */
export const EU_LANGUAGES: ReadonlySet<string> = new Set([
  'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'ga', 'hr', 'hu', 'it',
  'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv',
]);

/** Yetişkin / kumar / şüpheli içerik için alan adı ve başlık sezgisi (kaba; blok listesiyle birlikte kullanılır). */
const EXCLUDED_KEYWORDS =
  /(porn|xxx|xvideo|xhamster|xnxx|hentai|sex|nsfw|onlyfans|chaturbate|stripchat|camsoda|livejasmin|bongacams|escort|adult|nude|erotic|erotik|fetish|casino|gambl|poker|slots?\b|betting|\bbet|bet\d|sportsbook|lottery|jackpot|bingo|satta|matka|pachinko|pachislot|torrent|warez|crack|keygen|pirate)/i;

export const hasExcludedKeyword = (domain: string): boolean => EXCLUDED_KEYWORDS.test(domain);

/** Başlık için daha dar desen: haber başlıklarındaki sıradan kelimeler (ör. "sex abuse") siteyi dışlamasın. */
const EXCLUDED_TITLE = /\b(porn\w*|xxx|hentai|nsfw|onlyfans|escorts?|casinos?|sportsbook|betting|poker|slots|cams?\s+live|live\s+sex\s+cams?)\b/i;

export const hasExcludedTitle = (title: string): boolean => EXCLUDED_TITLE.test(title);

/** Bot doğrulama, erişim engeli ya da park edilmiş alan adı sayfası: taranacak gerçek ana sayfa yok, bot istenmiyor. */
const CHALLENGE_OR_PARKED_TITLE = /(checking your browser|just a moment|attention required|browser check|not a bot|are you a robot|access denied|acesso bloqueado|acceso bloqueado|domain information|domain (is )?for sale|votre domaine .* créé)/i;

export const isChallengeOrParkedTitle = (title: string): boolean => CHALLENGE_OR_PARKED_TITLE.test(title);

/** Seed + alan adının SHA-256'sı: aynı seed ile her zaman aynı karışık sıra. */
export function sampleKey(seed: string, domain: string): string {
  return createHash('sha256').update(`${seed}:${domain}`).digest('hex');
}

export function deterministicOrder<T extends { readonly domain: string }>(rows: readonly T[], seed: string): T[] {
  return rows.map((r) => ({ r, k: sampleKey(seed, r.domain) })).toSorted((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).map((x) => x.r);
}

/** hosts biçimli blok listesi (0.0.0.0 alan.adi) -> alan adı kümesi. */
export function parseHostsBlocklist(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^(?:0\.0\.0\.0|127\.0\.0\.1)\s+([^\s#]+)/.exec(line.trim());
    if (m?.[1] && m[1] !== '0.0.0.0' && m[1] !== 'localhost') out.add(m[1].toLowerCase());
  }
  return out;
}

/** Alan adı ya da herhangi bir üst alanı listede mi (a.b.example.com -> example.com da denetlenir, TLD hariç). */
export function isBlocklisted(host: string, blocklist: ReadonlySet<string>): boolean {
  const labels = host.toLowerCase().replace(/^www\./, '').split('.');
  for (let i = 0; i < labels.length - 1; i += 1) {
    const candidate = labels.slice(i).join('.');
    if (blocklist.has(candidate) || blocklist.has(`www.${candidate}`)) return true;
  }
  return false;
}

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ne', 'or', 'go', 'gob', 'gouv']);

/** Kayıt edilebilir alan adının ilk etiketi (google.co.uk -> google); aynı markanın ülke alanlarını tekilleştirir. */
export function brandOf(host: string): string {
  const labels = host.toLowerCase().replace(/^www\./, '').split('.');
  const n = labels.length;
  if (n >= 3 && (labels[n - 1] ?? '').length === 2 && SECOND_LEVEL.has(labels[n - 2] ?? '')) return labels[n - 3] ?? host;
  return labels[n - 2] ?? host;
}

/** Ana sayfanın giriş/oturum sayfasına yönlenmesi (taranmaz: giriş yapılmaz, form gönderilmez). */
export const looksLikeLoginPage = (url: URL): boolean => /(^|\/)(login|log-in|signin|sign-in|auth|sso|account\/login|accounts)(\/|$|\?)/i.test(url.pathname) || /^(login|accounts|auth|sso|signin)\./i.test(url.hostname);

export type LanguageSource = 'html-lang' | 'content-language' | 'og-locale' | 'text-heuristic' | 'none';

export interface LanguageGuess {
  readonly lang: string | null;
  readonly source: LanguageSource;
}

const primary = (tag: string): string => tag.trim().toLowerCase().split(/[-_]/)[0] ?? '';

const EN_STOPWORDS = new Set(['the', 'and', 'of', 'to', 'for', 'with', 'in', 'on', 'your', 'you', 'our', 'is', 'are', 'more', 'about', 'from', 'by', 'all', 'new', 'how', 'we', 'that', 'this', 'learn']);

/** Görünür metin yaklaşığı: script/style/svg atılır, etiketler boşluğa çevrilir. */
export function visibleText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** lang özniteliği yoksa sayfa dışlanmasın diye (lang eksikliği de bir erişilebilirlik bulgusu) metin sezgisi. */
function englishByText(html: string): boolean {
  const text = visibleText(html).toLowerCase();
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  // Japonca/Kiril vb. sayfadaki birkaç Latin kelime İngilizce sayılmasın.
  if (letters === 0 || latin / letters < 0.8) return false;
  const words = text.match(/\p{Script=Latin}+/gu) ?? [];
  if (words.length < 40) return false;
  const hits = words.filter((w) => EN_STOPWORDS.has(w)).length;
  return hits / words.length >= 0.08;
}

export function guessLanguage(html: string, contentLanguage: string | null): LanguageGuess {
  const htmlTag = /<html\b[^>]*>/i.exec(html)?.[0] ?? '';
  const lang = /\blang\s*=\s*["']?([a-zA-Z]{2,3}(?:[-_][a-zA-Z0-9]+)*)/i.exec(htmlTag)?.[1];
  if (lang) return { lang: primary(lang), source: 'html-lang' };
  if (contentLanguage?.trim()) return { lang: primary(contentLanguage.split(',')[0] ?? ''), source: 'content-language' };
  const og = /<meta[^>]+property=["']og:locale["'][^>]*content=["']([a-zA-Z_-]+)["']/i.exec(html)?.[1];
  if (og) return { lang: primary(og), source: 'og-locale' };
  if (englishByText(html)) return { lang: 'en', source: 'text-heuristic' };
  return { lang: null, source: 'none' };
}

export const isAllowedLanguage = (g: LanguageGuess): boolean => g.lang !== null && EU_LANGUAGES.has(g.lang);

export function pageTitle(html: string): string {
  return (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}
