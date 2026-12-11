import { kindToTemplate, type PageKind } from './page-kind.js';
import type { Platform, Template } from './types.js';

/**
 * URL deseninden sayfa türü tahmini. Sıra önemlidir:
 *   1) sepet/ödeme/hesap (Shopware'de /checkout/cart sepettir, Shopify'da /account/login hesaptır),
 *   2) genel türler (arama, form/iletişim, yasal, dokümantasyon, medya, blog/haber, liste),
 *   3) ürün/kategori, 4) bilgi sayfaları (içerik), 5) yol şekline göre tahmin (zayıf).
 * Genel türler ürün/kategoriden önce gelir ki haber sitesindeki "/haber/baslik-1234567" ürün sanılmasın;
 * desenler ilk segmente (ya da kurumsal kapsayıcının hemen altına) bağlıdır ki "/urun/iletisim-kablosu" form sanılmasın.
 */
interface Rule {
  readonly kind: PageKind;
  readonly patterns: readonly RegExp[];
}

const FUNNEL_RULES: readonly Rule[] = [
  {
    kind: 'cart',
    patterns: [/\/checkout\/cart(\/|$)/, /\/(cart|basket|sepet|sepetim|alisveris-sepeti|alisveris-sepetim)(\/|$)/],
  },
  {
    kind: 'checkout',
    patterns: [/\/checkouts?(\/|$)/, /\/(odeme|siparis-ver|siparis\/odeme|payment|order\/checkout)(\/|$)/],
  },
  {
    kind: 'account',
    patterns: [
      /\/(account|my-account|hesabim|hesap|uyelik|uye-ol|uye-girisi|giris|giris-yap|login|log-in|register|signin|sign-in|signup|sign-up|kayit|kayit-ol|customer|profil|siparislerim|favorilerim|favoriler|wishlist|sifremi-unuttum|forgot-password|reset-password)(\/|$)/,
    ],
  },
];

const COMMERCE_RULES: readonly Rule[] = [
  {
    kind: 'product',
    patterns: [
      /\/products?\/[^/]+/, // Shopify /products/x, WooCommerce /product/x
      /\/urun\/[^/]+/,
      /(^|\/)p\/[^/]+/,
      /\/detail\/[0-9a-f]{32}/, // Shopware 6 teknik URL
      /-p-\d+/, // yaygın TR deseni (…-p-12345)
      /-p\d{4,}/,
      /\/[^/]*-\d{6,}(\.html)?$/, // slug + uzun ürün no (Ticimax / özel altyapı)
      /\/[^/]+\/sw\d{4,}$/, // Shopware örnek ürün no
      /-[a-z]-\d{5,}$/, // tek harf işaret + ürün no (LCW …-o-5284581)
    ],
  },
  {
    kind: 'category',
    patterns: [
      /\/collections\/[^/]+/, // Shopify
      /\/product-category\//, // WooCommerce
      /\/(kategori|category|categories|c|koleksiyon|katalog|mvc|kampanya|kampanyalar|outlet)\/[^/]+/,
      /-c-\d+/,
      /-c\d{2,}$/,
      /\/navigation\/[0-9a-f]{32}/, // Shopware 6 teknik URL
    ],
  },
];

/** Kurumsal kapsayıcılar: "/kurumsal/iletisim", "/yardim/sss", "/legal/privacy" gibi ikinci segmentte de eşleşsin. */
const CONTAINER = '(?:\\/(?:kurumsal|corporate|company|sirket|pages?|sayfa|sayfalar|bilgi|info|statik|static|musteri-hizmetleri|customer-service|destek|support|yardim|help|legal|yasal|politikalar|policies))?';
/** Segment sonu: "/", yol sonu ya da "-" (iletisim-formu, contact-us). */
const head = (words: string, end = '(?=\\/|$|-)'): RegExp => new RegExp(`^${CONTAINER}\\/(?:${words})${end}`);
const exact = (words: string): RegExp => head(words, '(?=\\/|$)');

const BLOG_WORDS = 'blogs?|haberler|haber|news|duyurular|duyuru|makaleler|makale|articles?|yazilar|yazi|posts?|insights|stories|story|basin|press|basin-odasi|newsroom|press-releases|basin-bultenleri|journal|dergi|magazine|etkinlikler|etkinlik|events?|icerikler|icerik';
const LISTING_SEGMENTS = 'tag|tags|etiket|etiketler|author|authors|yazar|yazarlar|archive|archives|arsiv|topics?|konu|konular';

const GENERIC_RULES: readonly Rule[] = [
  { kind: 'search', patterns: [exact('search|arama|ara|find|ara-bul|results|search-results')] },
  {
    kind: 'form',
    patterns: [
      head('iletisim|contact|bize-ulasin|bize-ulas|get-in-touch|teklif-al|teklif-iste|demo-talep|request-demo|book-a-demo|basvuru|abone-ol|subscribe|newsletter|geri-bildirim|feedback|sikayet|destek-talebi|support-request|siparis-takip|order-tracking|track-order|rezervasyon|reservation'),
      exact('form|formlar|forms|teklif|demo|randevu|appointment|apply|basvur|quote|booking|bulten|oneri'),
    ],
  },
  {
    kind: 'legal',
    patterns: [
      head('(?:kvkk|gizlilik|cerez|cookie|privacy|aydinlatma)[a-z0-9-]*', '(?=\\/|$)'),
      // Erişilebilirlik beyanı tam segment: "/accessibility-checker" gibi ürün sayfaları yasal metin sayılmasın.
      exact('erisilebilirlik|erisilebilirlik-beyani|erisilebilirlik-bildirimi|erisilebilirlik-politikasi|accessibility|accessibility-statement|accessibility-policy'),
      head('terms|tos|kullanim-kosullari|kullanim-sartlari|kosullar|sartlar|sozlesme|sozlesmeler|mesafeli-satis|uyelik-sozlesmesi|legal|yasal|imprint|impressum|kunye|disclaimer|yasal-uyari|iade-kosullari|iade-politikasi|refund|return-policy|returns-policy|shipping-policy|gdpr|ccpa|politika|politikalar|policy|policies'),
    ],
  },
  {
    kind: 'docs',
    patterns: [
      exact('docs?|documentation|dokumantasyon|dokumanlar|belgeler|kilavuz|kilavuzlar|guides?|rehber|rehberler|manual|kb|knowledge-base|bilgi-bankasi|help|help-center|yardim|yardim-merkezi|sss|faqs?|sikca-sorulan-sorular|support|destek|api-docs|developers?|reference'),
    ],
  },
  { kind: 'media', patterns: [exact('videos?|videolar|galeri|gallery|galleries|foto|fotograflar|photos|media|medya|podcasts?|webinars?|tv')] },
  {
    kind: 'listing',
    patterns: [
      new RegExp(`^\\/(?:${BLOG_WORDS})\\/(?:category|kategori|${LISTING_SEGMENTS})(\\/|$)`),
      new RegExp(`^\\/(?:${LISTING_SEGMENTS})\\/[^/]+`),
      /\/(page|sayfa)\/\d+$/,
      /^\/\d{4}(\/\d{2})?$/, // WordPress yıl/ay arşivi
      // Tek segmentlik merkez sayfalar; altındaki sayfalar içeriktir (aşağıdaki content kuralı).
      /^\/(hizmetler|hizmetlerimiz|services|solutions|cozumler|projeler|projects|referanslar|references|portfolio|portfolyo|ekibimiz|ekip|team|kariyer|careers|jobs|is-ilanlari|ilanlar|subeler|branches|locations|magazalar|stores)$/,
    ],
  },
  { kind: 'blog-index', patterns: [new RegExp(`^\\/(?:${BLOG_WORDS})$`), /^\/blogs\/[^/]+$/] },
  {
    kind: 'content',
    patterns: [
      new RegExp(`^\\/(?:${BLOG_WORDS})\\/[^/]+`),
      /^\/\d{4}\/\d{2}(\/\d{2})?\/[^/]+/, // WordPress tarihli kalıcı bağlantı
      /^\/(hizmetler|hizmetlerimiz|services|solutions|cozumler|projeler|projects|referanslar|portfolio|portfolyo|kariyer|careers|jobs)\/[^/]+/,
    ],
  },
];

const INFO_PAGES =
  /\/(hakkimizda|iletisim|sss|yardim|help|faq|blog|kvkk|gizlilik|privacy|terms|kosullar|sozlesme|cerez|cookie|magazalar|magaza|stores|kariyer|careers|about|contact|iade|kargo|sitemap|site-haritasi|pages?|kurumsal|yatirimci|surdurulebilirlik|basin|press|search|arama|statik|static|siparis-takip|order-tracking|hediye-karti|gift-card|proje)(\/|$|-)/;

/** Dosya ve makine uçları: taranacak HTML sayfası değil. */
const FILE_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|avif|ico|zip|rar|gz|xml|json|txt|csv|xlsx?|docx?|pptx?|mp3|mp4|webm|mov|css|js|rss|atom)$/i;
const MACHINE_PATHS = /^\/(wp-json|wp-admin|wp-login\.php|xmlrpc\.php|cdn-cgi|feed|rss|api\/v\d+|graphql|_next|static\/media)(\/|$)|\/feed\/?$/i;

/** Dil/ülke önekleri (/tr, /en-gb, /tr-TR/TR) sınıflandırma öncesi atılır. /c ve /p gibi yollar korunur. */
const LOCALE_PREFIX = /^\/(tr|en|de|fr|nl|ar|ru|es|it|pl|ro|bg|el|az|ka|uk|kk)(-[a-z]{2})?(\/[a-z]{2})?(?=\/|$)/;

export function normalizePath(url: URL): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    decoded = url.pathname;
  }
  const lower = decoded.toLowerCase().replace(/\/+$/, '') || '/';
  return lower.replace(LOCALE_PREFIX, '') || '/';
}

/** Yol derinliği (yerel önek atılmış segment sayısı); ana sayfa 0. */
export const pathDepth = (url: URL): number => normalizePath(url).split('/').filter(Boolean).length;

/**
 * Site tipi: e-ticaret sitesinde eşleşmeyen sığ slug'lar kategoridir (eski davranış);
 * genel sitede (kurumsal, blog, kamu, SaaS) aynı slug'lar içerik sayfasıdır.
 */
export type SiteType = 'ecommerce' | 'generic';

export interface KindClassification {
  readonly kind: PageKind | 'skip';
  /** true: açık bir desenle eşleşti; false: yalnızca yol şekline göre tahmin (fallback). */
  readonly strong: boolean;
}

const matchRule = (rules: readonly Rule[], path: string): PageKind | null => rules.find((r) => r.patterns.some((re) => re.test(path)))?.kind ?? null;

export function classifyKind(url: URL, platform: Platform = 'unknown', siteType: SiteType = 'ecommerce'): KindClassification {
  if (FILE_EXT.test(url.pathname)) return { kind: 'skip', strong: true };
  const path = normalizePath(url);
  if (MACHINE_PATHS.test(path)) return { kind: 'skip', strong: true };
  if (path === '/') return { kind: 'home', strong: true };
  const kind = matchRule(FUNNEL_RULES, path) ?? matchRule(GENERIC_RULES, path) ?? matchRule(COMMERCE_RULES, path);
  if (kind) return { kind, strong: true };
  if (INFO_PAGES.test(path)) return { kind: 'content', strong: true };
  return { kind: fallbackByShape(path, platform, siteType), strong: false };
}

export interface Classification {
  readonly template: Template | 'skip';
  /** true: açık bir desenle eşleşti; false: yalnızca yol şekline göre tahmin (fallback). */
  readonly strong: boolean;
}

/** Rapor şablonu (6 değer, API sözleşmesi): türün eşlendiği şablon. Varsayılan site tipi e-ticaret (eski davranış). */
export function classifyUrlDetailed(url: URL, platform: Platform = 'unknown', siteType: SiteType = 'ecommerce'): Classification {
  const { kind, strong } = classifyKind(url, platform, siteType);
  return { template: kind === 'skip' ? 'skip' : kindToTemplate(kind), strong };
}

export function classifyUrl(url: URL, platform: Platform = 'unknown'): Template | 'skip' {
  return classifyUrlDetailed(url, platform).template;
}

/**
 * Hiçbir desen eşleşmezse: e-ticaret ana sayfasındaki sığ "slug" linkleri çoğunlukla kategoridir;
 * ikas/Ticimax ürünleri kök dizinde uzun slug olabilir. Genel sitede slug'lar içerik sayfasıdır.
 */
function fallbackByShape(path: string, platform: Platform, siteType: SiteType): PageKind {
  const segments = path.split('/').filter(Boolean);
  const last = segments.at(-1) ?? '';
  if (siteType === 'generic') return 'content';
  if (segments.length === 0 || segments.length > 3) return 'other';
  if (/\d{5,}/.test(last)) return 'product';
  const isRootSlugPlatform = platform === 'ikas' || platform === 'ticimax';
  if (isRootSlugPlatform && segments.length === 1 && last.split('-').length >= 4) return 'product';
  return 'category';
}

/** Platforma göre sepet/ödeme için yoklanacak yaygın yollar (linkten bulunamazsa). */
export function probePaths(platform: Platform): Readonly<Record<'cart' | 'checkout', readonly string[]>> {
  switch (platform) {
    case 'shopify':
    case 'ikas':
      return { cart: ['/cart'], checkout: ['/checkout'] };
    case 'woocommerce':
      return { cart: ['/sepet/', '/cart/'], checkout: ['/odeme/', '/checkout/'] };
    case 'shopware':
      return { cart: ['/checkout/cart'], checkout: ['/checkout/confirm'] };
    case 'ticimax':
      return { cart: ['/sepetim'], checkout: ['/odeme'] };
    case 'akinon':
      return { cart: ['/baskets/basket/'], checkout: ['/orders/checkout/'] };
    default:
      return { cart: ['/sepet', '/sepetim', '/cart'], checkout: ['/odeme', '/checkout'] };
  }
}
