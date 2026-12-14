import { chromium, type Browser, type BrowserContext } from 'playwright';
import { BLOCKED_RESOURCE_TYPES, USER_AGENT, VIEWPORTS } from './config.js';
import { log } from './log.js';
import { hostGuard } from './net-guard.js';
import type { ViewportName } from './types.js';

export interface LaunchOptions {
  /** Bazı CDN/bot yöneticileri headless Chromium'un HTTP/2 bağlantısını kesiyor (ERR_HTTP2_PROTOCOL_ERROR).
   *  Yedek yol: HTTP/1.1. Kimlik (user-agent) değişmez; bu bir protokol geri dönüşüdür, gizlenme değildir. */
  readonly disableHttp2: boolean;
  /** Doluysa Chromium bu yerel portta uzaktan hata ayıklama açar (Lighthouse aynı tarayıcıya bağlanır). */
  readonly debugPort?: number | null;
}

/**
 * Tarayıcı süreci yabancı sayfaları çalıştırır: runner belirteci, GitHub kimlik isteği ve Anthropic ayarları gibi ortam
 * değişkenleri ona geçmez.
 */
export function browserEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const secret = /TOKEN|SECRET|PASSWORD|_KEY$|^ACTIONS_|^ANTHROPIC_|^API_BASE$/i;
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !secret.test(e[0])));
}

/**
 * channel 'chromium': tam Chromium'un yeni headless kipi. Playwright'ın varsayılan "headless shell"
 * yapısı bazı CDN'lerde (ör. Akamai, lcw.com) bağlantı düzeyinde kesiliyor; tam yapı aynı bot UA'sıyla açılıyor.
 */
export async function launchBrowser(options: LaunchOptions = { disableHttp2: false }): Promise<Browser> {
  return chromium.launch({
    channel: 'chromium',
    headless: true,
    env: browserEnv(),
    args: [
      ...(options.disableHttp2 ? ['--disable-http2'] : []),
      ...(options.debugPort ? [`--remote-debugging-port=${options.debugPort}`, '--remote-debugging-address=127.0.0.1'] : []),
    ],
  });
}

/**
 * Bot kimliğini açıkça beyan eden bağlam. Gizlenme (stealth) yok: bot koruması bizi
 * engelliyorsa bu bir "engellendi" sonucu olarak raporlanır, aşılmaya çalışılmaz.
 */
export interface ContextOptions {
  /**
   * true döndüğü sürece görsel/medya istekleri engellenmez (yalnız ekran görüntüsü alınan taramada;
   * görselsiz ekran görüntüsü kanıt olarak yanıltıcıdır). Varsayılan: hep engelli.
   */
  readonly allowImages?: () => boolean;
}

export async function createContext(browser: Browser, viewport: ViewportName, options: ContextOptions = {}): Promise<BrowserContext> {
  const vp = VIEWPORTS.find((v) => v.name === viewport);
  if (!vp) throw new Error(`Bilinmeyen görüntü alanı: ${viewport}`);
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: vp.width, height: vp.height },
    isMobile: vp.isMobile,
    hasTouch: vp.isMobile,
    locale: 'tr-TR',
    extraHTTPHeaders: { 'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.6' },
  });
  // SSRF: tarayıcının her isteği (belge, script, XHR) DNS kontrolünden geçer; özel aralığa çözülen host kesilir.
  // Playwright yönlendirme adımlarını route'a uğratmaz; o adımlar loadPage'deki son URL kontrolüyle yakalanır.
  await context.route('**/*', async (route) => {
    const request = route.request();
    if (BLOCKED_RESOURCE_TYPES.has(request.resourceType()) && !options.allowImages?.()) return route.abort();
    const url = request.url();
    if (!/^https?:/i.test(url)) return route.continue();
    const reason = await hostGuard.checkUrl(url);
    if (reason) {
      log.warn(`[ssrf] istek kesildi: ${reason}`);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return context;
}
