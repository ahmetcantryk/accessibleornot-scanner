import type { APIRequestContext, Page } from 'playwright';
import { errorMessage, log } from './log.js';
import type { Throttle } from './politeness.js';
import { ACCESSIBILITY_STATEMENT_TEXT, type StatementStatus } from './rule-text-tr.js';
import { safeGet } from './safe-request.js';

/**
 * EAA (AB 2019/882) Ek V / BFSG §14 + BFSGV: hizmet sağlayıcı erişilebilirlik bilgisini (beyan) yayımlamalı.
 * Ana sayfada (keşifte zaten açık) beyan linki aranır; aynı kökendeyse tek hafif GET ile açıldığı doğrulanır.
 * WCAG bulgusu değildir; skora ve bulgu listesine girmez (report.legal).
 */

export const STATEMENT_BASIS = 'EAA (EU) 2019/882 Annex V; BFSG §14 + BFSGV (DE)';
export const STATEMENT_TIMEOUT_MS = 10_000;
const MAX_LINKS = 3000;

/** Tarayıcıdan okunan link (collectStatementLinks). */
export interface StatementLinkCandidate {
  readonly href: string;
  readonly text: string;
  readonly ariaLabel: string;
  readonly title: string;
  /** footer / role=contentinfo içinde (ya da id/class'ında "footer" geçen kapsayıcıda). */
  readonly inFooter: boolean;
}

export interface StatementMatch {
  readonly url: string;
  readonly text: string;
  readonly inFooter: boolean;
  /** strong: açık beyan ifadesi ("Erklärung zur Barrierefreiheit"); weak: yalnız "Barrierefreiheit"/"Accessibility". */
  readonly strength: 'strong' | 'weak';
  readonly sameOrigin: boolean;
}

export type StatementReachability = 'reachable' | 'unreachable' | 'not-verified';

export interface AccessibilityStatementCheck {
  readonly kind: 'eaa-accessibility-statement';
  readonly status: StatementStatus;
  readonly basis: string;
  /** Her zaman false: WCAG ölçütü değil, belgelendirme gereği. */
  readonly wcag: false;
  /** Her zaman false: 0-100 skora girmez. */
  readonly affectsScore: false;
  readonly url: string | null;
  readonly linkText: string | null;
  readonly inFooter: boolean | null;
  readonly reachability: StatementReachability | null;
  readonly httpStatus: number | null;
  readonly titleTr: string;
  readonly descriptionTr: string;
  readonly titleEn: string;
  readonly descriptionEn: string;
}

export interface LegalSignals {
  readonly accessibilityStatement: AccessibilityStatementCheck;
}

/** Aksan/büyük harf farkını siler (Erklärung -> erklarung, ERİŞİLEBİLİRLİK -> erisilebilirlik). */
const normalize = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`´]/g, "'").replace(/[\s_-]+/g, ' ').trim();

const STRONG =
  /accessibility statement|erklarung zur barrierefreiheit|barrierefreiheitserklarung|erklaerung zur barrierefreiheit|barrierefreiheitserklaerung|declaration d'?\s?accessibilite|toegankelijkheidsverklaring|declaracion de accesibilidad|dichiarazione di accessibilita|erisilebilirlik (beyani|bildirimi|beyannamesi)/;
const WEAK = /accessibility|barrierefrei|accessibilite|toegankelijkheid|accesibilidad|accessibilita|erisilebilirlik/;

function strengthOf(c: StatementLinkCandidate): 'strong' | 'weak' | null {
  const decodedHref = (() => {
    try {
      return decodeURIComponent(c.href);
    } catch {
      return c.href;
    }
  })();
  const fields = [c.text, c.ariaLabel, c.title, decodedHref].map(normalize);
  if (fields.some((f) => STRONG.test(f))) return 'strong';
  return fields.some((f) => WEAK.test(f)) ? 'weak' : null;
}

function resolveHttp(href: string, origin: string): URL | null {
  try {
    const url = new URL(href, origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

const bareHost = (host: string): string => host.replace(/^www\./, '');

/** Adayların en iyisi: güçlü desen > zayıf, footer > diğer, aynı köken > başka köken, belge sırası. */
export function findStatementLink(links: readonly StatementLinkCandidate[], origin: string): StatementMatch | null {
  const base = new URL(origin);
  const scored = links.flatMap((c, index) => {
    const strength = strengthOf(c);
    const url = strength ? resolveHttp(c.href, origin) : null;
    if (!strength || !url) return [];
    const sameOrigin = url.protocol === base.protocol && bareHost(url.host) === bareHost(base.host);
    const rank = (strength === 'strong' ? 4 : 0) + (c.inFooter ? 2 : 0) + (sameOrigin ? 1 : 0);
    const text = (c.text || c.ariaLabel || c.title).replace(/\s+/g, ' ').trim().slice(0, 120);
    return [{ rank, index, match: { url: url.toString(), text, inFooter: c.inFooter, strength, sameOrigin } satisfies StatementMatch }];
  });
  const best = scored.toSorted((a, b) => b.rank - a.rank || a.index - b.index)[0];
  return best?.match ?? null;
}

export interface StatementCheckDeps {
  /** HTTP durum kodunu döner (yönlendirmeler izlenmiş); ağ hatasında fırlatır. */
  readonly fetchStatus: (url: string) => Promise<number>;
  readonly isAllowed: (url: string) => boolean;
}

function result(status: StatementStatus, fields: Partial<AccessibilityStatementCheck> = {}): AccessibilityStatementCheck {
  const text = ACCESSIBILITY_STATEMENT_TEXT[status];
  return {
    kind: 'eaa-accessibility-statement',
    status,
    basis: STATEMENT_BASIS,
    wcag: false,
    affectsScore: false,
    url: null,
    linkText: null,
    inFooter: null,
    reachability: null,
    httpStatus: null,
    titleTr: text.tr.title,
    descriptionTr: text.tr.description,
    titleEn: text.en.title,
    descriptionEn: text.en.description,
    ...fields,
  };
}

/** Ana sayfa taranamadığında (ya da test/eski çağrı). */
export const NOT_CHECKED_STATEMENT: AccessibilityStatementCheck = result('not-checked');

/** Link yoksa missing; başka köken ya da robots yasağında istek atılmaz (pass, doğrulanmadı); 2xx/3xx pass, diğerleri unreachable. */
export async function checkStatement(match: StatementMatch | null, deps: StatementCheckDeps): Promise<AccessibilityStatementCheck> {
  if (!match) return result('missing');
  const found = { url: match.url, linkText: match.text, inFooter: match.inFooter };
  if (!match.sameOrigin || !deps.isAllowed(match.url)) return result('pass', { ...found, reachability: 'not-verified' });
  try {
    const httpStatus = await deps.fetchStatus(match.url);
    const ok = httpStatus >= 200 && httpStatus < 400;
    return result(ok ? 'pass' : 'unreachable', { ...found, httpStatus, reachability: ok ? 'reachable' : 'unreachable' });
  } catch (err) {
    log.warn(`[beyan] ${match.url} açılamadı: ${errorMessage(err)}`);
    return result('unreachable', { ...found, reachability: 'unreachable' });
  }
}

/** Kibar tek istek: hız sınırı beklenir, net-guard'lı safeGet (her yönlendirmede SSRF denetimi). */
export function playwrightStatusFetcher(request: APIRequestContext, throttle: Throttle, timeoutMs: number = STATEMENT_TIMEOUT_MS): StatementCheckDeps['fetchStatus'] {
  return async (url) => {
    await throttle.wait();
    const res = await safeGet(request, url, { timeout: timeoutMs });
    return res.status();
  };
}

/** Tarayıcıda çalışır (page.evaluate); dış değişken kullanmaz. */
function readStatementLinks(max: number): StatementLinkCandidate[] {
  // No named inner functions here: tsx/esbuild wraps them in __name(), which does not exist in the page.
  return Array.from(document.querySelectorAll('a[href]'))
    .slice(0, max)
    .map((a) => ({
      href: (a as HTMLAnchorElement).href,
      text: (a.textContent ?? '').slice(0, 200),
      ariaLabel: a.getAttribute('aria-label') ?? '',
      title: a.getAttribute('title') ?? '',
      inFooter: a.closest('footer, [role="contentinfo"], [id*="footer" i], [class*="footer" i]') !== null,
    }));
}

/** Açık sayfadaki linkleri okur; hata taramayı durdurmaz (null: okunamadı, sonuç "not-checked" olur). */
export async function collectStatementLinks(page: Page): Promise<StatementLinkCandidate[] | null> {
  try {
    return await page.evaluate(readStatementLinks, MAX_LINKS);
  } catch (err) {
    log.warn(`[beyan] linkler okunamadı (${page.url()}): ${errorMessage(err)}`);
    return null;
  }
}
