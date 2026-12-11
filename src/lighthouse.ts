import { createServer } from 'node:net';
import type { Browser as PptrBrowser, HTTPRequest, Page as PptrPage } from 'puppeteer-core';
import { USER_AGENT } from './config.js';
import { errorMessage, log } from './log.js';
import { METRIC_CATEGORIES, METRICS_FORM_FACTOR, METRICS_THROTTLING, MetricsRunError, type LhrLike } from './metrics.js';
import { hostGuard } from './net-guard.js';
import type { Throttle } from './politeness.js';

/**
 * Lighthouse oturumu: Playwright'ın `--remote-debugging-port` ile açtığı Chromium'a puppeteer-core ile bağlanır
 * (ayrı Chrome başlatılmaz). Her ölçüm yeni bir sekmede koşar; sekmenin her isteği SSRF kontrolünden geçer
 * (Playwright'ın context.route'u bu sekmeyi kapsamaz). Görseller burada indirilir: LCP ve aktarım boyutu
 * görselsiz ölçülemez. User-agent bot kimliğimizdir (gizlenme yok).
 */

export const LIGHTHOUSE_ENGINE = 'lighthouse@13';
/** Sekme kapatma / bağlantı kesme için en fazla bekleme. */
const CLEANUP_MAX_MS = 3_000;

export interface MetricsSession {
  readonly measure: (url: string, timeoutMs: number) => Promise<LhrLike>;
  readonly close: () => Promise<void>;
}

/** Yerel, boş bir TCP portu (Chromium uzaktan hata ayıklama portu için). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('Boş port bulunamadı'))));
    });
  });
}

function withCap<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([promise, cap]).finally(() => clearTimeout(timer));
}

/** SSRF: özel aralığa çözülen host'a giden istek kesilir; http(s) dışı (data:, blob:) olduğu gibi geçer. */
function guardRequest(request: HTTPRequest): void {
  if (request.isInterceptResolutionHandled()) return;
  const url = request.url();
  const decide = /^https?:/i.test(url) ? hostGuard.checkUrl(url) : Promise.resolve(null);
  void decide
    .then((reason) => {
      if (!reason) return request.continue();
      log.warn(`[ssrf] lighthouse isteği kesildi: ${reason}`);
      return request.abort('blockedbyclient');
    })
    .catch(() => undefined);
}

/** Lighthouse'un kendi varsayılanı (45 sn) ile ölçüm süresinin yarısından küçüğü. */
const LOAD_WAIT_MAX_MS = 45_000;
const LOAD_WAIT_SHARE = 0.5;

/**
 * Yükleme beklemesi ölçüm süresinin yarısını geçmez: ağı hiç susmayan (reklam/uzun yoklama) sayfalarda Lighthouse
 * beklemeyi bitirip denetimleri koşacak süre bulsun. Eskiden süre - 5 sn idi; bu sayfalar her zaman zaman aşımına düşüyordu.
 */
export function loadWaitMs(timeoutMs: number): number {
  return Math.max(5_000, Math.min(LOAD_WAIT_MAX_MS, Math.floor(timeoutMs * LOAD_WAIT_SHARE)));
}

function lighthouseFlags(timeoutMs: number) {
  return {
    logLevel: 'error' as const,
    output: 'json' as const,
    onlyCategories: [...METRIC_CATEGORIES],
    formFactor: METRICS_FORM_FACTOR,
    throttlingMethod: METRICS_THROTTLING,
    emulatedUserAgent: USER_AGENT,
    disableFullPageScreenshot: true,
    maxWaitForLoad: loadWaitMs(timeoutMs),
    maxWaitForFcp: Math.max(5_000, Math.min(15_000, timeoutMs - 5_000)),
  };
}

async function openTab(browser: PptrBrowser): Promise<PptrPage> {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', guardRequest);
  return page;
}

export async function openLighthouseSession(port: number, throttle: Throttle): Promise<MetricsSession> {
  // Lighthouse içe aktarımı ~3 sn (Sentry, trace engine); yalnız ölçüm yapılacaksa yüklenir.
  const [{ navigation }, { default: puppeteer }] = await Promise.all([import('lighthouse'), import('puppeteer-core')]);
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });

  const measure = async (url: string, timeoutMs: number): Promise<LhrLike> => {
    const page = await openTab(browser);
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new MetricsRunError(`ölçüm ${Math.round(timeoutMs / 1000)} sn içinde bitmedi`, true));
      }, timeoutMs);
    });
    try {
      await throttle.wait();
      // navigationGather `signal`'i destekler (sayfa yüklemesini keser) ama genel tip bildiriminde yok; nesne değişkenle geçilir.
      const options = { flags: lighthouseFlags(timeoutMs), signal: controller.signal };
      const run = navigation(page, url, options);
      run.catch(() => undefined); // zaman aşımından sonra gelen ret işlenmemiş kalmasın
      const result = await Promise.race([run, timeout]);
      if (!result) throw new MetricsRunError('Lighthouse sonuç döndürmedi', false);
      return result.lhr;
    } finally {
      clearTimeout(timer);
      await withCap(page.close().catch(() => undefined), CLEANUP_MAX_MS);
    }
  };

  const close = async (): Promise<void> => {
    const done = await withCap(
      browser.disconnect().then(
        () => true,
        (err: unknown) => {
          log.warn(`Lighthouse bağlantısı kesilemedi: ${errorMessage(err)}`);
          return true;
        },
      ),
      CLEANUP_MAX_MS,
    );
    if (done === undefined) log.warn('Lighthouse bağlantısı zamanında kesilmedi; devam ediliyor.');
  };

  return { measure, close };
}
