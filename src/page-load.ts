import type { Page } from 'playwright';
import { BOT_CHALLENGE_RETRY_WAIT_MS, NAVIGATION_TIMEOUT_MS, PAGE_LOAD_MAX_MS, SETTLE_TIMEOUT_MS } from './config.js';
import { hostGuard } from './net-guard.js';
import type { Throttle } from './politeness.js';

export interface LoadOutcome {
  readonly ok: boolean;
  readonly blocked: boolean;
  readonly httpStatus: number | null;
  readonly finalUrl: string;
  readonly error: string | null;
}

const CHALLENGE_TITLE = /just a moment|attention required|access denied|erişim engellendi|are you a (robot|human)|captcha|security check|pardon our interruption|request unsuccessful/i;
const CHALLENGE_DOM = [
  '#challenge-form',
  '#cf-challenge-running',
  'iframe[src*="challenges.cloudflare.com"]',
  '#px-captcha',
  'iframe[src*="captcha-delivery.com"]', // DataDome
  '#main-iframe[src*="_Incapsula_Resource"]',
].join(',');

async function looksLikeChallenge(page: Page, status: number | null): Promise<boolean> {
  if (status === 403 || status === 429 || status === 503) return true;
  const title = await page.title().catch(() => '');
  if (CHALLENGE_TITLE.test(title)) return true;
  return (await page.locator(CHALLENGE_DOM).count().catch(() => 0)) > 0;
}

/** Sayfanın kalan süresiyle sınırlı bekleme (Playwright 0'ı "sınırsız" sayar; en az 1 ms). */
const within = (deadline: number, ms: number): number => Math.max(1, Math.min(ms, deadline - Date.now()));

async function settle(page: Page, deadline: number): Promise<void> {
  await page.waitForLoadState('load', { timeout: within(deadline, SETTLE_TIMEOUT_MS * 2) }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: within(deadline, SETTLE_TIMEOUT_MS) }).catch(() => undefined);
}

/**
 * Hız sınırına uyarak sayfayı açar. Bot doğrulaması görülürse bir kez bekleyip
 * (JS doğrulaması kendiliğinden geçebilir) yeniden kontrol eder; aşmaya çalışmaz.
 * `maxMs`: yükleme sert sınırı (goto + yerleşme + doğrulama beklemesi; hız sınırı beklemesi hariç), en çok PAGE_LOAD_MAX_MS.
 */
export async function loadPage(page: Page, url: string, throttle: Throttle, maxMs: number = PAGE_LOAD_MAX_MS): Promise<LoadOutcome> {
  if (maxMs <= 0) return { ok: false, blocked: false, httpStatus: null, finalUrl: page.url(), error: 'Süre sınırı' };
  await throttle.wait();
  const deadline = Date.now() + Math.min(maxMs, PAGE_LOAD_MAX_MS);
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: within(deadline, NAVIGATION_TIMEOUT_MS) });
    const httpStatus = res?.status() ?? null;
    // Yönlendirme sonrası SSRF kontrolü: son URL özel bir adrese çözülüyorsa içerik okunmaz, sayfa boşaltılır.
    const ssrf = await hostGuard.checkUrl(page.url());
    if (ssrf) {
      await page.goto('about:blank').catch(() => undefined);
      return { ok: false, blocked: false, httpStatus, finalUrl: 'about:blank', error: `SSRF koruması: ${ssrf}` };
    }
    await settle(page, deadline);
    if (await looksLikeChallenge(page, httpStatus)) {
      // Doğrulama beklemesine süre kalmadıysa beklenmez; sayfa engellenmiş sayılır.
      if (deadline - Date.now() > BOT_CHALLENGE_RETRY_WAIT_MS) await page.waitForTimeout(BOT_CHALLENGE_RETRY_WAIT_MS);
      const stillBlocked = await looksLikeChallenge(page, page.url() === url ? httpStatus : null);
      if (stillBlocked) {
        return { ok: false, blocked: true, httpStatus, finalUrl: page.url(), error: 'Bot koruması / erişim engeli' };
      }
    }
    if (httpStatus !== null && httpStatus >= 400) {
      return { ok: false, blocked: false, httpStatus, finalUrl: page.url(), error: `HTTP ${httpStatus}` };
    }
    return { ok: true, blocked: false, httpStatus, finalUrl: page.url(), error: null };
  } catch (err) {
    return { ok: false, blocked: false, httpStatus: null, finalUrl: page.url(), error: (err as Error).message.split('\n')[0] ?? 'Bilinmeyen hata' };
  }
}
