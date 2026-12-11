import type { Page } from 'playwright';
import { errorMessage, log } from './log.js';

/**
 * Önce "reddet" denenir: tarama botunun izleme çerezlerine onay vermesi gerekmez ve sitenin
 * analitiğini kirletmez. Reddet yoksa "kabul et"e düşülür (yalnızca bu tarama oturumu içinde).
 */
const REJECT_SELECTORS = [
  '#onetrust-reject-all-handler',
  '#CybotCookiebotDialogBodyButtonDecline',
  '#didomi-notice-disagree-button',
  'button[data-testid="uc-deny-all-button"]',
  '.cky-btn-reject',
  '#cookieseal-banner-reject',
];

const ACCEPT_SELECTORS = [
  '#onetrust-accept-btn-handler',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#CybotCookiebotDialogBodyButtonAccept',
  '#didomi-notice-agree-button',
  'button[data-testid="uc-accept-all-button"]',
  '.cky-btn-accept',
  '#cookieseal-banner-accept',
  '#ins-cookie-accept',
];

const REJECT_TEXT = /^(tümünü reddet|tüm çerezleri reddet|reddet|reject all|reject|decline|only necessary|yalnızca zorunlu|sadece zorunlu çerezler)$/i;
const ACCEPT_TEXT = /^(tümünü kabul et|tüm çerezleri kabul et|tüm çerezlere izin ver|kabul et|kabul ediyorum|anladım|tamam|accept all|accept all cookies|accept|i agree|allow all)$/i;

export type ConsentOutcome = 'none' | 'dismissed' | 'present-not-dismissed';

async function clickIfVisible(page: Page, selectors: readonly string[], text: RegExp): Promise<boolean> {
  for (const selector of selectors) {
    const el = page.locator(selector).first();
    if (await el.isVisible().catch(() => false)) {
      await el.click({ timeout: 3_000 });
      return true;
    }
  }
  const byRole = page.getByRole('button', { name: text }).first();
  if (await byRole.isVisible().catch(() => false)) {
    await byRole.click({ timeout: 3_000 });
    return true;
  }
  return false;
}

const FALLBACK_MARK = 'data-accessibleornot-consent-close';

/**
 * Yedek yol: bilinen CMP yoksa, "çerez/cookie" metni içeren sabit konumlu kutudaki kapatma düğmesini bul.
 * Erişilebilir adı "kapat/close" olan ya da kutudaki tek düğme seçilir. Bulunan düğme işaretlenip tıklanır.
 */
async function clickFallbackClose(page: Page): Promise<boolean> {
  const found = await page.evaluate((mark) => {
    const containers = Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) => {
      const style = getComputedStyle(el);
      return (style.position === 'fixed' || style.position === 'sticky') && el.offsetHeight > 30 && (el.textContent ?? '').length < 1500 && /çerez|cookie/i.test(el.textContent ?? '');
    });
    for (const box of containers) {
      const buttons = Array.from(box.querySelectorAll<HTMLElement>('button, [role="button"]')).filter((b) => b.offsetParent !== null);
      const named = buttons.find((b) => /kapat|close|^\s*[x×✕]\s*$/i.test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent ?? ''}`));
      const target = named ?? (buttons.length === 1 ? buttons[0] : undefined);
      if (target) {
        target.setAttribute(mark, '1');
        return true;
      }
    }
    return false;
  }, FALLBACK_MARK);
  if (!found) return false;
  await page.locator(`[${FALLBACK_MARK}]`).first().click({ timeout: 3_000 });
  return true;
}

/** Çerez bannerını kapatır. Banner bulunur ama kapatılamazsa raporlar; axe yine çalışır ve banner da denetime girer. */
export async function dismissConsent(page: Page): Promise<ConsentOutcome> {
  try {
    const clicked =
      (await clickIfVisible(page, REJECT_SELECTORS, REJECT_TEXT)) ||
      (await clickIfVisible(page, ACCEPT_SELECTORS, ACCEPT_TEXT)) ||
      (await clickFallbackClose(page));
    if (clicked) {
      await page.waitForTimeout(800);
      return 'dismissed';
    }
    const stillVisible = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('body *')).some((el) => {
        const style = getComputedStyle(el);
        return (style.position === 'fixed' || style.position === 'sticky') && el.offsetHeight > 30 && (el.textContent ?? '').length < 1500 && /çerez|cookie/i.test(el.textContent ?? '');
      }),
    );
    return stillVisible ? 'present-not-dismissed' : 'none';
  } catch (err) {
    log.warn(`[consent] ${errorMessage(err)}`);
    return 'present-not-dismissed';
  }
}
