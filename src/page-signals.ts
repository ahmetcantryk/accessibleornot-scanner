import type { Page } from 'playwright';
import type { KindClassification, SiteType } from './classify.js';
import type { PageKind } from './page-kind.js';
import { errorMessage, log } from './log.js';
import type { Platform } from './types.js';

/**
 * Sayfa işaretleri: URL deseni yetmediğinde türü DOM'dan düzeltmek için.
 * Keşifte açılan sayfalarda (ana sayfa, liste/kategori atlamaları) toplanır; tarama döngüsü de aynı işlevi kullanabilir.
 */
export interface PageSignals {
  readonly forms: number;
  /** Arama/gizli/düğme dışı görünür form alanı (input, select, textarea). */
  readonly formFields: number;
  readonly passwordFields: number;
  readonly searchFields: number;
  readonly articles: number;
  readonly h1: number;
  /** video/audio/iframe (YouTube, Vimeo) sayısı. */
  readonly media: number;
  /** Sepete ekle düğmesi, Product şeması ya da sepet formu görüldü. */
  readonly commerce: boolean;
}

export const EMPTY_SIGNALS: PageSignals = { forms: 0, formFields: 0, passwordFields: 0, searchFields: 0, articles: 0, h1: 0, media: 0, commerce: false };

/** Tarayıcıda çalışır (page.evaluate); dış değişken kullanmaz. */
function readSignals(): PageSignals {
  const doc = document;
  const fields = Array.from(doc.querySelectorAll('form input, form select, form textarea')).filter((el) => {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    return !['hidden', 'submit', 'button', 'reset', 'image', 'search'].includes(type) && !(el.getAttribute('name') ?? '').match(/^(q|s|search|query|ara)$/i);
  });
  const buttons = Array.from(doc.querySelectorAll('button, input[type="submit"], a')).slice(0, 2000);
  const addToCart = buttons.some((b) => /sepete ekle|add to (cart|bag)|in den warenkorb/i.test((b.textContent ?? '') + ((b as HTMLInputElement).value ?? '')));
  return {
    forms: doc.forms.length,
    formFields: fields.length,
    passwordFields: doc.querySelectorAll('input[type="password"]').length,
    searchFields: doc.querySelectorAll('input[type="search"], [role="search"] input, input[name="q"], input[name="s"]').length,
    articles: doc.querySelectorAll('article').length,
    h1: doc.querySelectorAll('h1').length,
    media: doc.querySelectorAll('video, audio, iframe[src*="youtube"], iframe[src*="vimeo"]').length,
    commerce:
      addToCart ||
      doc.querySelector('[itemtype*="schema.org/Product"], form[action*="cart"], form[action*="sepet"], [data-add-to-cart], .add_to_cart_button') !== null ||
      /"@type"\s*:\s*"Product"/.test(Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent ?? '').join(' ')),
  };
}

/** İşaretleri okur; sayfa kapanmış ya da betik hatası olursa uyarı yazılır ve boş işaret döner (keşif durmaz). */
export async function collectSignals(page: Page): Promise<PageSignals> {
  try {
    return await page.evaluate(readSignals);
  } catch (err) {
    log.warn(`[keşif] sayfa işaretleri okunamadı (${page.url()}): ${errorMessage(err)}`);
    return EMPTY_SIGNALS;
  }
}

const REFINABLE: ReadonlySet<PageKind> = new Set<PageKind>(['content', 'other', 'category']);

/**
 * URL sınıflandırmasını sayfa işaretleriyle düzeltir. Açık desenle bulunmuş e-ticaret/yasal/arama türlerine dokunmaz;
 * yalnız zayıf tahminler ile "içerik/diğer" düzeltilir.
 */
export function refineKind(base: KindClassification, signals: PageSignals): PageKind | 'skip' {
  if (base.kind === 'skip' || base.kind === 'home') return base.kind;
  if (base.strong && !REFINABLE.has(base.kind)) return base.kind;
  if (signals.passwordFields > 0) return 'account';
  if (signals.formFields >= 3 && signals.articles <= 1) return 'form';
  if (signals.articles >= 3) return base.kind === 'category' ? 'category' : 'listing';
  if (base.strong) return base.kind;
  if (signals.articles === 1 && signals.h1 >= 1) return 'content';
  if (signals.media > 0 && signals.articles === 0 && signals.formFields === 0) return 'media';
  return base.kind;
}

const ANCHOR_HINTS: readonly (readonly [PageKind, RegExp])[] = [
  ['account', /^(giriş( yap)?|üye (girişi|ol)|oturum aç|hesabım|log ?in|sign ?(in|up)|register|kayıt ol|my account)$/i],
  ['form', /^(iletişim|bize ulaşın|bize yazın|teklif al|demo (talep et|iste)|başvur(u)?|contact( us)?|get in touch|request a demo|randevu al)$/i],
  ['search', /^(ara|arama|search)$/i],
  ['legal', /(kvkk|gizlilik|çerez|cookie|privacy|kullanım koşulları|terms|aydınlatma metni|mesafeli satış|yasal uyarı|erişilebilirlik beyanı|accessibility statement)/i],
  ['docs', /^(sss|sıkça sorulan sorular|yardım( merkezi)?|faq|help( center)?|docs|dokümantasyon|destek)$/i],
  ['blog-index', /^(blog|haberler|duyurular|makaleler|news|insights|basın odası|newsroom)$/i],
];

/** Link metninden tür ipucu (yalnız URL deseni zayıfken kullanılır; ör. "/bize-yazin" -> "İletişim" metni). */
export function kindFromAnchorText(text: string): PageKind | null {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length === 0 || clean.length > 60) return null;
  // Türkçe büyük harf (İ/I) ve İngilizce metin için iki küçük harf biçimi de denenir.
  const forms = [clean.toLocaleLowerCase('tr-TR'), clean.toLowerCase()];
  return ANCHOR_HINTS.find(([, re]) => forms.some((f) => re.test(f)))?.[0] ?? null;
}

/**
 * Site tipi: ana sayfada ticaret işareti (sepete ekle, Product şeması) varsa e-ticaret; yoksa açık e-ticaret linki sayısına bakılır:
 * platform izi bulunduysa 1, bulunmadıysa 2 link yeter. Platform izi tek başına yetmez: platform tespiti HTML'de geçen
 * kelimeye bakar ve içerik sitesinde (ör. WooCommerce entegrasyonundan söz eden bir SaaS) yanlış pozitif verir (ölçüldü).
 * Genel sitede eşleşmeyen slug'lar kategori değil içerik sayılır; ürün atlaması ve sepet/ödeme yoklaması yapılmaz.
 */
export function detectSiteType(platform: Platform, signals: PageSignals, strongCommerceLinks: number): SiteType {
  if (signals.commerce) return 'ecommerce';
  const needed = platform === 'unknown' ? 2 : 1;
  return strongCommerceLinks >= needed ? 'ecommerce' : 'generic';
}
