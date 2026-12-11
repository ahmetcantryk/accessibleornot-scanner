import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROBOTS_UA_TOKEN, USER_AGENT } from '../../src/config.js';
import { parseRobots } from '../../src/robots-parser.js';
import {
  brandOf,
  deterministicOrder,
  guessLanguage,
  hasExcludedKeyword,
  hasExcludedTitle,
  isAllowedLanguage,
  isBlocklisted,
  isChallengeOrParkedTitle,
  looksLikeLoginPage,
  pageTitle,
  parseHostsBlocklist,
  type LanguageGuess,
} from './list-filters.js';

/**
 * Tranco CSV'sinden tekrarlanabilir araştırma listesi:
 *   1. ilk --top satır, 2. alan adı sezgisi + blok listesi ile dışlama, 3. seed'li SHA-256 sırası,
 *   4. sırayla ağ ön denetimi (robots.txt bu bota "/" izni veriyor mu, ana sayfa HTTPS'te 200 + HTML mi, dil AB/EN mi,
 *      giriş sayfasına yönlenmiyor mu, aynı marka daha önce alındı mı), 5. ilk --count uygun site.
 * Site başına en çok 3 istek (robots, ana sayfa, gerekirse yönlenilen kökün robots'u); aynı anda farklı host'lara --concurrency istek.
 * Kullanım: tsx research/scripts/build-list.ts --tranco top-1m.csv --blocklist hosts --out research/lists/x.txt --screen screen.csv
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

interface Args {
  readonly tranco: string;
  readonly blocklist: string;
  readonly out: string;
  readonly screen: string;
  readonly top: number;
  readonly count: number;
  readonly seed: string;
  readonly concurrency: number;
  readonly header: string;
  readonly exclude: string | null;
  readonly cache: string | null;
}

interface Row {
  readonly rank: number;
  readonly domain: string;
}

interface Verdict {
  readonly row: Row;
  readonly ok: boolean;
  readonly reason: string;
  readonly finalUrl: string | null;
  readonly lang: LanguageGuess | null;
  /** Yalnız elle gözden geçirme için ekran CSV'sine (yerel, commit edilmez). */
  readonly title?: string;
}

function parseCli(): Args {
  const { values } = parseArgs({
    options: {
      tranco: { type: 'string' }, blocklist: { type: 'string' }, out: { type: 'string' }, screen: { type: 'string' },
      top: { type: 'string', default: '10000' }, count: { type: 'string', default: '300' }, seed: { type: 'string', default: 'aon-2026-12' },
      concurrency: { type: 'string', default: '12' }, header: { type: 'string', default: '' }, exclude: { type: 'string' }, cache: { type: 'string' },
    },
  });
  const need = (k: 'tranco' | 'blocklist' | 'out' | 'screen'): string => {
    const v = values[k];
    if (!v) throw new Error(`--${k} gerekli`);
    return v;
  };
  const int = (v: string, name: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} pozitif tam sayı olmalı`);
    return n;
  };
  return {
    tranco: need('tranco'), blocklist: need('blocklist'), out: need('out'), screen: need('screen'),
    top: int(values.top, 'top'), count: int(values.count, 'count'), seed: values.seed, concurrency: int(values.concurrency, 'concurrency'), header: values.header,
    exclude: values.exclude ?? null,
    cache: values.cache ?? null,
  };
}

function parseTranco(text: string, top: number): Row[] {
  return text.split(/\r?\n/).slice(0, top).map((line) => {
    const [rank, domain] = line.split(',');
    return { rank: Number(rank), domain: (domain ?? '').trim().toLowerCase() };
  }).filter((r) => Number.isInteger(r.rank) && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(r.domain));
}

async function get(url: string): Promise<Response> {
  return fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' }, redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BODY_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString('utf8');
}

const robotsCache = new Map<string, Promise<boolean>>();

/** RFC 9309: 4xx -> kısıt yok; 5xx / ağ hatası -> yasak sayılır (temkinli; tarayıcı da böyle davranır). */
function robotsAllowsHome(origin: string): Promise<boolean> {
  const cached = robotsCache.get(origin);
  if (cached) return cached;
  const robotsUrl = `${origin}/robots.txt`;
  const p = (async () => {
    try {
      const res = await get(robotsUrl);
      if (res.status >= 400 && res.status < 500) return true;
      if (res.status >= 500) return false;
      const body = await readCapped(res);
      return parseRobots(robotsUrl, body).isAllowed(`${origin}/`, ROBOTS_UA_TOKEN) !== false;
    } catch {
      return false;
    }
  })();
  robotsCache.set(origin, p);
  return p;
}

async function screen(row: Row): Promise<Omit<Verdict, 'row'>> {
  const no = (reason: string, finalUrl: string | null = null, lang: LanguageGuess | null = null) => ({ ok: false, reason, finalUrl, lang });
  const origin = `https://${row.domain}`;
  if (!(await robotsAllowsHome(origin))) return no('robots-disallow-or-unreachable');
  let res: Response;
  try {
    res = await get(`${origin}/`);
  } catch (err) {
    return no(`fetch-error:${err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.name) : 'unknown'}`.slice(0, 80));
  }
  const final = new URL(res.url);
  if (final.protocol !== 'https:') return no('final-not-https', res.url);
  if (res.status !== 200) return no(`http-${res.status}`, res.url);
  if (!(res.headers.get('content-type') ?? '').includes('html')) return no('not-html', res.url);
  if (looksLikeLoginPage(final)) return no('login-page', res.url);
  if (final.origin !== origin && !(await robotsAllowsHome(final.origin))) return no('robots-disallow-final-origin', res.url);
  const html = await readCapped(res);
  if (html.length < 500) return no('tiny-body', res.url);
  const title = pageTitle(html);
  const lang = guessLanguage(html, res.headers.get('content-language'));
  return titleVerdict({ ok: true, reason: 'ok', finalUrl: res.url, lang, title }, final.hostname);
}

/** Başlık/dil kuralları: ağdan gelen ve önbellekten okunan "ok" kayıtlarına aynı şekilde uygulanır. */
function titleVerdict(v: Omit<Verdict, 'row'>, finalHost: string): Omit<Verdict, 'row'> {
  const title = v.title ?? '';
  if (hasExcludedTitle(title) || hasExcludedKeyword(finalHost)) return { ...v, ok: false, reason: 'excluded-category-title' };
  if (isChallengeOrParkedTitle(title)) return { ...v, ok: false, reason: 'bot-challenge-or-parked' };
  if (!v.lang || !isAllowedLanguage(v.lang)) return { ...v, ok: false, reason: `language:${v.lang?.lang ?? 'unknown'}` };
  return v;
}

const SCREEN_MAX_MS = 45_000;

/** Önceki ekran CSV'si: aynı alan adını yeniden istemeden kararı yeniden kullanır (yalnız ağ sonucu; başlık/dil kuralları yeniden uygulanır). */
type Cache = ReadonlyMap<string, Omit<Verdict, 'row'>>;

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

const NETWORK_REASONS = /^(ok|language|robots-|http-|fetch-error|final-not-https|not-html|login-page|tiny-body|screen-timeout)/;

async function loadCache(file: string | null): Promise<Cache> {
  const cache = new Map<string, Omit<Verdict, 'row'>>();
  if (!file || !existsSync(file)) return cache;
  const lines = (await readFile(file, 'utf8')).split(/\r?\n/).slice(1).filter((l) => l !== '');
  for (const line of lines) {
    const [, domain, , reason, finalUrl, lang, source, title] = parseCsvLine(line);
    // Metin sezgisiyle kabul edilenler yeniden denetlenir (sezgi sıkılaştırıldı).
    if (!domain || !reason || !NETWORK_REASONS.test(reason) || (reason === 'ok' && source === 'text-heuristic')) continue;
    const ok = reason === 'ok';
    cache.set(domain, { ok, reason, finalUrl: finalUrl || null, lang: lang ? { lang, source: (source || 'none') as LanguageGuess['source'] } : null, title: title ?? '' });
  }
  return cache;
}

async function screenWithCache(row: Row, cache: Cache): Promise<Omit<Verdict, 'row'>> {
  const hit = cache.get(row.domain);
  if (!hit) return screenCapped(row);
  if (!hit.ok) return hit;
  return titleVerdict(hit, new URL(hit.finalUrl ?? `https://${row.domain}`).hostname);
}

/** Tek sitenin ön denetimi için sert sınır: asılı kalan soket batch'i kilitlemesin. */
async function screenCapped(row: Row): Promise<Omit<Verdict, 'row'>> {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<Omit<Verdict, 'row'>>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'screen-timeout', finalUrl: null, lang: null }), SCREEN_MAX_MS);
  });
  return Promise.race([screen(row), cap]).finally(() => clearTimeout(timer));
}

/** Elle dışlama dosyası: "alan.adi  # neden" satırları; neden ilk kelimeye indirgenir (adult, gambling, piracy, malware...). */
function parseExclusions(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([a-z0-9.-]+\.[a-z]{2,})\s*(?:#\s*([a-z-]+))?/i.exec(line);
    if (m?.[1]) out.set(m[1].toLowerCase(), (m[2] ?? 'manual').toLowerCase());
  }
  return out;
}

const csvCell = (v: string | number | null): string => {
  const s = v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main(): Promise<void> {
  const args = parseCli();
  const rows = parseTranco(await readFile(args.tranco, 'utf8'), args.top);
  const blocklist = parseHostsBlocklist(await readFile(args.blocklist, 'utf8'));
  const cache = await loadCache(args.cache);
  const manual = args.exclude ? parseExclusions(await readFile(args.exclude, 'utf8')) : new Map<string, string>();
  const prefiltered: Verdict[] = [];
  const eligible: Row[] = [];
  for (const row of rows) {
    const manualReason = manual.get(row.domain);
    if (manualReason !== undefined) prefiltered.push({ row, ok: false, reason: `manual:${manualReason}`, finalUrl: null, lang: null });
    else if (hasExcludedKeyword(row.domain)) prefiltered.push({ row, ok: false, reason: 'excluded-category-domain', finalUrl: null, lang: null });
    else if (isBlocklisted(row.domain, blocklist)) prefiltered.push({ row, ok: false, reason: 'blocklist', finalUrl: null, lang: null });
    else eligible.push(row);
  }
  const ordered = deterministicOrder(eligible, args.seed);
  const screened: Verdict[] = [];
  const brands = new Set<string>();
  const accepted: Verdict[] = [];
  for (let i = 0; i < ordered.length && accepted.length < args.count; i += args.concurrency) {
    const batch = ordered.slice(i, i + args.concurrency);
    const results = await Promise.all(batch.map(async (row) => ({ row, ...(await screenWithCache(row, cache)) })));
    // Marka tekilleştirme batch içinde de sıra korunarak yapılır (tekrarlanabilirlik).
    for (const v of results) {
      if (v.ok && accepted.length < args.count) {
        const brand = brandOf(new URL(v.finalUrl ?? `https://${v.row.domain}`).hostname);
        if (brands.has(brand) || brands.has(brandOf(v.row.domain))) {
          screened.push({ ...v, ok: false, reason: 'duplicate-brand' });
          continue;
        }
        brands.add(brand);
        brands.add(brandOf(v.row.domain));
        accepted.push(v);
        screened.push(v);
      } else {
        screened.push(v.ok ? { ...v, ok: false, reason: 'quota-full' } : v);
      }
    }
    process.stderr.write(`\r${i + batch.length} denetlendi, ${accepted.length}/${args.count} uygun`);
  }
  process.stderr.write('\n');

  const header = args.header ? args.header.split('\\n').map((l) => `# ${l}`) : [];
  const lines = [...header, '# pages: home', ...accepted.map((v) => `https://${v.row.domain}/`)];
  await mkdir(path.dirname(path.resolve(args.out)), { recursive: true });
  await writeFile(args.out, `${lines.join('\n')}\n`, 'utf8');

  const all = [...prefiltered, ...screened];
  const csv = ['rank,domain,ok,reason,final_url,lang,lang_source,title', ...all.map((v) => [v.row.rank, v.row.domain, v.ok ? 1 : 0, v.reason, v.finalUrl, v.lang?.lang ?? null, v.lang?.source ?? null, v.title ?? null].map(csvCell).join(','))];
  await writeFile(args.screen, `${csv.join('\n')}\n`, 'utf8');

  const tally = new Map<string, number>();
  for (const v of all) {
    const key = v.reason.split(':')[0] ?? v.reason;
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  process.stdout.write(`${JSON.stringify({ topRows: rows.length, prefiltered: prefiltered.length, screened: screened.length, accepted: accepted.length, reasons: Object.fromEntries(tally) }, null, 2)}\n`);
}

// undici, okuması iptal edilmiş bir soketin kapanışında iç doğrulama hatası fırlatabiliyor (Node 24, yakalanamayan yerde).
// Yalnız bu durumda süreç sürer; o istek zaten bitmiştir. Başka her hata süreci durdurur.
process.on('uncaughtException', (err: Error & { code?: string }) => {
  if (err.code === 'ERR_ASSERTION' && (err.stack ?? '').includes('undici')) {
    process.stderr.write(`\n[uyarı] undici iç hatası yok sayıldı: ${err.message}\n`);
    return;
  }
  throw err;
});

await main();
