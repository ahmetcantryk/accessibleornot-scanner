import type { Page } from 'playwright';
import { VIEWPORTS } from './config.js';
import type { Capturer } from './shot-collector.js';
import { cropClip, HOME_SHOT_LADDER, SHOT_JPEG_QUALITY, withinSize, type Rect, type ShotAttempt } from './shot-math.js';
import type { ViewportName } from './types.js';

/**
 * Playwright ile görüntü çekimi. Ana sayfa: tam sayfa (yükseklik merdivenle sınırlı), JPEG.
 * Bulgu: öğe merkeze kaydırılır, üstüne kırmızı çerçeve (fixed, tıklanamaz) çizilir, öğe + 24 px kırpılır, çerçeve kaldırılır.
 * Sayfanın DOM'una yalnız geçici çerçeve eklenir; tarama bittikten sonra çalışır, axe sonucunu etkilemez.
 */

const FRAME_ID = '__aon_shot_frame';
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

/** Öğeyi bulur, merkeze kaydırır, çerçeveyi çizer; öğe yok/boyutsuzsa null. Geçersiz seçici de null. */
async function frameElement(page: Page, selector: string): Promise<FramedElement | null> {
  return page.evaluate(
    ({ selector, frameId }) => {
      let el: Element | null = null;
      try {
        el = document.querySelector(selector);
      } catch {
        return null;
      }
      if (!el) return null;
      // Görünümden uzun öğe üstten hizalanır (sol üst köşe kırpmada kalsın); diğerleri ortalanır.
      const tall = el.getBoundingClientRect().height > window.innerHeight * 0.8;
      el.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      document.getElementById(frameId)?.remove();
      const frame = document.createElement('div');
      frame.id = frameId;
      frame.setAttribute('aria-hidden', 'true');
      // Çerçeve görünüm alanına sıkıştırılır: kenara dayalı ya da taşan öğede de kenarlar görünür kalır.
      const left = Math.max(r.left - 3, 0);
      const top = Math.max(r.top - 3, 0);
      const right = Math.min(r.right + 3, window.innerWidth);
      const bottom = Math.min(r.bottom + 3, window.innerHeight);
      Object.assign(frame.style, {
        position: 'fixed',
        left: `${left}px`,
        top: `${top}px`,
        width: `${Math.max(right - left, 6)}px`,
        height: `${Math.max(bottom - top, 6)}px`,
        border: '3px solid #e00000',
        boxSizing: 'border-box',
        background: 'transparent',
        zIndex: '2147483647',
        pointerEvents: 'none',
        margin: '0',
        padding: '0',
      });
      document.documentElement.appendChild(frame);
      return { rect: { x: r.left, y: r.top, width: r.width, height: r.height }, viewport: { width: window.innerWidth, height: window.innerHeight } };
    },
    { selector, frameId: FRAME_ID },
  );
}

const removeFrame = (page: Page): Promise<void> =>
  page.evaluate((frameId) => document.getElementById(frameId)?.remove(), FRAME_ID).catch(() => undefined);

async function crop(page: Page, selector: string, timeoutMs: number): Promise<Uint8Array | null> {
  const framed = await frameElement(page, selector);
  if (!framed) return null;
  try {
    const clip = cropClip(framed.rect, framed.viewport);
    if (!clip) return null;
    return await page.screenshot({ ...SCREENSHOT_BASE, quality: SHOT_JPEG_QUALITY, clip, timeout: timeoutMs });
  } finally {
    await removeFrame(page);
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
