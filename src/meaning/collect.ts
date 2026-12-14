import type { CDPSession, Page } from 'playwright';
import type { FocusStop, ImageEvidence, MeaningEvidence, TextEvidence } from './types.js';

/**
 * Ana sayfadan kanıt. Yalnız okur: form göndermez, hiçbir şeye tıklamaz; Tab tuşuna basar (düğmeleri çalıştırmaz).
 * Not: evaluate içinde adlandırılmış işlev yok (tsx __name yardımcısı sayfada tanımsız).
 */

export const MAX_IMAGES = 10;
const MAX_LINKS = 40;
const MAX_TEXTS = 8;
const MAX_MESSAGES = 6;
export const MAX_TABS = 45;
/** Modele giden görselin uzun kenarı (px): tanımaya yeter, token'ı düşük tutar. */
const IMAGE_MAX_EDGE = 400;
const IMAGE_TIMEOUT_MS = 1_500;
const ATTR = 'data-aon-meaning';

interface RawItem {
  readonly id: string;
  readonly selector: string;
  readonly text: string;
  readonly near: string;
  readonly href: string;
}
interface RawPage {
  readonly lang: string;
  readonly title: string;
  readonly images: readonly RawItem[];
  readonly links: readonly RawItem[];
  readonly texts: readonly RawItem[];
  readonly messages: readonly RawItem[];
}

async function readPage(page: Page): Promise<RawPage> {
  return page.evaluate(
    ({ attr, maxImages, maxLinks, maxTexts, maxMessages }) => {
      const groups = [
        { prefix: 'img', query: 'img', max: maxImages },
        { prefix: 'link', query: 'a[href]', max: maxLinks },
        { prefix: 'text', query: 'main p, article p, section p, label, legend', max: maxTexts },
        { prefix: 'msg', query: '[role=alert], [class*=error i], [class*=hata i]', max: maxMessages },
      ];
      const out: Record<string, { id: string; selector: string; text: string; near: string; href: string }[]> = {};
      for (const g of groups) {
        const list: { id: string; selector: string; text: string; near: string; href: string }[] = [];
        const seen = new Set<string>();
        for (const el of document.querySelectorAll<HTMLElement>(g.query)) {
          if (list.length >= g.max) break;
          if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('[aria-hidden=true]')) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          let text = (el.getAttribute('aria-label') ?? el.innerText ?? '').replace(/\s+/g, ' ').trim();
          if (g.prefix === 'img') {
            const alt = el.getAttribute('alt');
            // alt'ı hiç olmayan görseli axe zaten bulur; ikon ve izleme pikseli atlanır.
            if (alt === null || r.width < 60 || r.height < 60) continue;
            text = alt.trim();
          }
          if (g.prefix === 'link' && text === '') continue;
          if (g.prefix === 'text' && text.length < 90) continue;
          if (g.prefix === 'msg' && (text.length < 2 || text.length > 200)) continue;
          const key = g.prefix === 'img' ? `${(el as HTMLImageElement).currentSrc}|${text}` : g.prefix === 'link' ? `${text}|${(el as HTMLAnchorElement).href}` : text;
          if (seen.has(key)) continue;
          seen.add(key);
          // Seçici: en yakın id'den aşağı nth-of-type yolu.
          const parts: string[] = [];
          let node: Element | null = el;
          while (node && node !== document.documentElement && parts.length < 8) {
            if (node.id && !/\s/.test(node.id)) {
              parts.unshift(`#${CSS.escape(node.id)}`);
              break;
            }
            let n = 1;
            let s = node.previousElementSibling;
            while (s) {
              if (s.tagName === node.tagName) n += 1;
              s = s.previousElementSibling;
            }
            parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${n})`);
            node = node.parentElement;
          }
          const box = el.closest('figure, li, article, tr') ?? el.parentElement;
          const near = ((box as HTMLElement | null)?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
          const id = `${g.prefix}-${list.length}`;
          if (g.prefix === 'img') el.setAttribute(attr, id);
          list.push({ id, selector: parts.join(' > ').slice(0, 480), text: text.slice(0, g.prefix === 'text' ? 700 : 240), near, href: g.prefix === 'link' && /[a-z]{3}/i.test((el as HTMLAnchorElement).pathname) ? `${(el as HTMLAnchorElement).host === location.host ? '' : (el as HTMLAnchorElement).host}${(el as HTMLAnchorElement).pathname}`.slice(0, 120) : '' });
        }
        out[g.prefix] = list;
      }
      return { lang: document.documentElement.lang, title: document.title.slice(0, 160), images: out['img'] ?? [], links: out['link'] ?? [], texts: out['text'] ?? [], messages: out['msg'] ?? [] };
    },
    { attr: ATTR, maxImages: MAX_IMAGES, maxLinks: MAX_LINKS, maxTexts: MAX_TEXTS, maxMessages: MAX_MESSAGES },
  );
}

async function captureImage(page: Page, cdp: CDPSession, raw: RawItem): Promise<ImageEvidence | null> {
  const loc = page.locator(`[${ATTR}="${raw.id}"]`);
  await loc.scrollIntoViewIfNeeded({ timeout: IMAGE_TIMEOUT_MS });
  // Tembel yüklenen görsel çizilmeden çekilirse boş çıkar ve alt metin yanlış sanılır: çözülmesi beklenir.
  const box = await loc.evaluate(async (el) => {
    await Promise.race([(el as HTMLImageElement).decode().catch(() => undefined), new Promise((ok) => setTimeout(ok, 1_000))]);
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const r = el.getBoundingClientRect();
    return { loaded: (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 1, x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
  });
  if (!box.loaded) return null;
  const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(box.width, box.height));
  // Yalnız görselin kendisi: üstüne binen etiket ve düğmeler gizlenir, alt metin onlardan sorumlu değildir.
  const only = await page.addStyleTag({ content: `*{visibility:hidden!important}[${ATTR}="${raw.id}"]{visibility:visible!important;opacity:1!important}` });
  try {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale }, captureBeyondViewport: true });
    return { id: raw.id, selector: raw.selector, alt: raw.text, near: raw.near, jpeg: Buffer.from(shot.data, 'base64') };
  } finally {
    await only.evaluate((el) => (el as Element).remove()).catch(() => undefined);
  }
}

interface Stop extends Omit<FocusStop, 'id'> {
  /** Sayfada bu öğeye ilk gelindiğinde verilen sıra; -1: odak belgede. */
  readonly seen: number;
  readonly tag: string;
  readonly inDialog: boolean;
}

/** Odaktaki öğe; ilk kez gelindiyse `index` ile işaretlenir. */
async function activeStop(page: Page, index: number): Promise<Stop> {
  return page.evaluate(
    ({ attr, index }) => {
      let el = document.activeElement as HTMLElement | null;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
      if (!el || el === document.body || el === document.documentElement) return { seen: -1, tag: 'body', selector: '', role: '', name: '', x: 0, y: 0, inDialog: false };
      const prev = el.getAttribute(attr);
      if (prev === null) el.setAttribute(attr, String(index));
      const r = el.getBoundingClientRect();
      const parts: string[] = [];
      let node: Element | null = el;
      while (node && node !== document.documentElement && parts.length < 8) {
        if (node.id && !/\s/.test(node.id)) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        let n = 1;
        let s = node.previousElementSibling;
        while (s) {
          if (s.tagName === node.tagName) n += 1;
          s = s.previousElementSibling;
        }
        parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${n})`);
        node = node.parentElement;
      }
      const label = (el as HTMLInputElement).labels?.[0]?.innerText;
      const name = el.getAttribute('aria-label') ?? label ?? (el.innerText || el.querySelector('img')?.alt || el.getAttribute('placeholder') || el.getAttribute('title') || '');
      return {
        seen: prev === null ? index : Number(prev),
        tag: el.tagName.toLowerCase(),
        selector: parts.join(' > ').slice(0, 480),
        role: el.getAttribute('role') ?? el.tagName.toLowerCase(),
        name: name.replace(/\s+/g, ' ').trim().slice(0, 80),
        x: Math.round(r.x + window.scrollX),
        y: Math.round(r.y + window.scrollY),
        inDialog: el.closest('dialog, [role=dialog], [role=alertdialog], [aria-modal=true]') !== null,
      };
    },
    { attr: `${ATTR}-tab`, index },
  );
}

export interface FocusWalk {
  readonly stops: readonly FocusStop[];
  readonly trap: FocusStop | null;
}

/**
 * Tab ile gezer. Tuzak: odak, baştaki durağa ya da belgeye dönmeden daha önce geçtiği bir durağa dönüyorsa ve bir tam tur
 * daha aynı yerde kalıyorsa. Açık pencere (dialog) ve gömülü çerçeve sayılmaz: orada dönmek beklenen davranıştır.
 */
export async function walkFocus(page: Page, signal?: AbortSignal): Promise<FocusWalk> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const stops: Stop[] = [];
  const asStop = (s: Stop, i: number): FocusStop => ({ id: `tab-${i}`, selector: s.selector, role: s.role, name: s.name, x: s.x, y: s.y });
  for (let i = 0; i < MAX_TABS; i += 1) {
    signal?.throwIfAborted();
    await page.keyboard.press('Tab');
    const s = await activeStop(page, stops.length);
    if (s.seen === -1 || s.seen === 0 && stops.length > 0) break;
    if (s.seen < stops.length) {
      const size = stops.length - s.seen;
      if (s.tag === 'iframe' || s.inDialog) break;
      for (let k = 0; k < size; k += 1) {
        await page.keyboard.press('Tab');
        const again = await activeStop(page, stops.length);
        if (again.seen < s.seen || again.seen >= stops.length) return { stops: stops.map(asStop), trap: null };
      }
      await page.keyboard.press('Escape');
      await page.keyboard.press('Tab');
      const escaped = await activeStop(page, stops.length);
      const out = escaped.seen < s.seen || escaped.seen >= stops.length;
      return { stops: stops.map(asStop), trap: out ? null : asStop(s, s.seen) };
    }
    stops.push(s);
  }
  return { stops: stops.map(asStop), trap: null };
}

/** `signal`: süre dolunca tuşa basmayı ve görüntü almayı bırakır (sonraki sayfaya karışmasın). */
export async function collectEvidence(page: Page, signal?: AbortSignal): Promise<MeaningEvidence> {
  const raw = await readPage(page);
  const cdp = await page.context().newCDPSession(page);
  const images: ImageEvidence[] = [];
  try {
    for (const item of raw.images) {
      signal?.throwIfAborted();
      const image = await captureImage(page, cdp, item).catch(() => null);
      if (image) images.push(image);
    }
  } finally {
    await cdp.detach().catch(() => undefined);
  }
  const walk = await walkFocus(page, signal);
  const texts = (list: readonly RawItem[]): TextEvidence[] => list.map(({ id, selector, text, near, href }) => ({ id, selector, text, near, ...(href ? { href } : {}) }));
  return { url: page.url(), lang: raw.lang, title: raw.title, images, links: texts(raw.links), texts: texts(raw.texts), messages: texts(raw.messages), focus: walk.stops, trap: walk.trap };
}
