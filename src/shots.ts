import type { Page } from 'playwright';
import { VIEWPORTS } from './config.js';
import type { Capturer } from './shot-collector.js';
import { cropClip, HOME_SHOT_LADDER, SHOT_JPEG_QUALITY, withinSize, type Rect, type ShotAttempt } from './shot-math.js';
import type { ViewportName } from './types.js';

/**
 * Playwright ile görüntü çekimi. Ana sayfa: tam sayfa (yükseklik merdivenle sınırlı), JPEG.
 * Bulgu: ilk görünür örnek öğe merkeze kaydırılır, o ve görünümdeki diğer örnekler kırmızıyla çerçevelenir (fixed,
 * tıklanamaz), çevresiyle birlikte kırpılır, çerçeveler kaldırılır.
 * Sayfanın DOM'una yalnız geçici çerçeve eklenir; tarama bittikten sonra çalışır, axe sonucunu etkilemez.
 */

const FRAME_ATTR = 'data-aon-shot-frame';
/** Yeniden boyutlandırma sonrası yerleşim için kısa bekleme. */
const RESIZE_SETTLE_MS = 400;

const SCREENSHOT_BASE = { type: 'jpeg', animations: 'disabled', caret: 'hide', scale: 'css' } as const;

const viewportOf = (name: ViewportName): { width: number; height: number } => {
  const vp = VIEWPORTS.find((v) => v.name === name);
  if (!vp) throw new Error(`Bilinmeyen görünüm: ${name}`);
  return { width: vp.width, height: vp.height };
};

async function fullPage(page: Page, timeoutMs: number, ladder: readonly ShotAttempt[]): Promise<Uint8Array | null> {
  const deadline = Date.now() + timeoutMs;
  const size = page.viewportSize();
  if (!size) return null;
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
  const take = async (attempt: ShotAttempt): Promise<Uint8Array | null> => {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    // fullPage + clip: clip belge koordinatındadır; belge daha kısaysa Playwright kendisi kırpar.
    return page.screenshot({
      ...SCREENSHOT_BASE,
      quality: attempt.quality,
      fullPage: true,
      clip: { x: 0, y: 0, width: size.width, height: attempt.maxHeight },
      timeout: left,
    });
  };
  return withinSize(take, ladder);
}

interface FramedElement {
  readonly rect: Rect;
  readonly viewport: { readonly width: number; readonly height: number };
}

/**
 * Örneklerden ilk görünür olanı ortalar ve görünümdeki bütün örnekleri çerçeveler; görünür örnek yoksa null.
 * Geçersiz seçici atlanır. Not: evaluate içinde adlandırılmış işlev yok (tsx __name yardımcısı sayfada tanımsız).
 */
async function frameElements(page: Page, selectors: readonly string[]): Promise<FramedElement | null> {
  return page.evaluate(
    ({ selectors, attr }) => {
      const els: Element[] = [];
      for (const selector of selectors) {
        try {
          const el = document.querySelector(selector);
          if (el && !els.includes(el) && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) els.push(el);
        } catch {
          // Geçersiz seçici (ör. gölge DOM hedefi): sıradaki örnek denenir.
        }
      }
      let target: Element | null = null;
      let targetInside = false;
      for (const el of els) {
        // Görünümden uzun öğe üstten hizalanır (sol üst köşe kırpmada kalsın); diğerleri ortalanır.
        const tall = el.getBoundingClientRect().height > window.innerHeight * 0.5;
        el.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        const inView = r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        // Kenarda solan kaydırıcı öğesi yerine, varsa görünümün içinde kalan örnek seçilir.
        const inside = r.left >= window.innerWidth * 0.05 && r.right <= window.innerWidth * 0.95;
        if (inView && (!target || (inside && !targetInside))) {
          target = el;
          targetInside = inside;
        }
        if (targetInside) break;
      }
      if (!target) return null;
      const tallTarget = target.getBoundingClientRect().height > window.innerHeight * 0.5;
      target.scrollIntoView({ block: tallTarget ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
      const main = target.getBoundingClientRect();
      for (const old of document.querySelectorAll(`[${attr}]`)) old.remove();
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        // Çerçeve görünüm alanına sıkıştırılır: kenara dayalı ya da taşan öğede de kenarlar görünür kalır.
        const left = Math.max(r.left - 8, 2);
        const top = Math.max(r.top - 8, 2);
        const right = Math.min(r.right + 8, window.innerWidth - 2);
        const bottom = Math.min(r.bottom + 8, window.innerHeight - 2);
        if (right <= left || bottom <= top) continue;
        const frame = document.createElement('div');
        frame.setAttribute(attr, '');
        frame.setAttribute('aria-hidden', 'true');
        Object.assign(frame.style, {
          position: 'fixed',
          left: `${left}px`,
          top: `${top}px`,
          width: `${right - left}px`,
          height: `${bottom - top}px`,
          border: '4px solid #e00000',
          borderRadius: '10px',
          // Beyaz dış çizgi: kırmızı ya da koyu zeminde de seçilir.
          boxShadow: '0 0 0 2px #ffffff',
          boxSizing: 'border-box',
          background: 'transparent',
          zIndex: '2147483647',
          pointerEvents: 'none',
          margin: '0',
          padding: '0',
        });
        document.documentElement.appendChild(frame);
      }
      return { rect: { x: main.left, y: main.top, width: main.width, height: main.height }, viewport: { width: window.innerWidth, height: window.innerHeight } };
    },
    { selectors: [...selectors], attr: FRAME_ATTR },
  );
}

const removeFrames = (page: Page): Promise<void> =>
  page
    .evaluate((attr) => {
      for (const el of document.querySelectorAll(`[${attr}]`)) el.remove();
    }, FRAME_ATTR)
    .catch(() => undefined);

async function crop(page: Page, selectors: readonly string[], timeoutMs: number): Promise<Uint8Array | null> {
  const framed = await frameElements(page, selectors);
  if (!framed) return null;
  try {
    const clip = cropClip(framed.rect, framed.viewport);
    if (!clip) return null;
    return await page.screenshot({ ...SCREENSHOT_BASE, quality: SHOT_JPEG_QUALITY, clip, timeout: timeoutMs });
  } finally {
    await removeFrames(page);
  }
}

async function homeResized(page: Page, viewport: ViewportName, timeoutMs: number): Promise<Uint8Array | null> {
  const original = page.viewportSize();
  if (!original) return null;
  const started = Date.now();
  await page.setViewportSize(viewportOf(viewport));
  try {
    await page.waitForTimeout(Math.min(RESIZE_SETTLE_MS, Math.max(0, timeoutMs / 4)));
    return await fullPage(page, timeoutMs - (Date.now() - started), HOME_SHOT_LADDER[viewport]);
  } finally {
    await page.setViewportSize(original).catch(() => undefined);
  }
}

export const playwrightCapturer: Capturer<Page> = {
  home: (page, viewport, timeoutMs) => fullPage(page, timeoutMs, HOME_SHOT_LADDER[viewport]),
  homeResized,
  crop,
};
