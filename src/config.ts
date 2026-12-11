/** Tarama motorunun sabitleri. Sır içermez; tümü herkese açık davranış ayarlarıdır. */
export const USER_AGENT = 'AccessibleOrNotBot/0.1 (+https://accessibleornot.com)';
export const ROBOTS_UA_TOKEN = 'AccessibleOrNotBot';

/** Aynı alan adına iki belge isteği arasında en az bu kadar beklenir (saniyede en fazla 1 istek). */
export const MIN_REQUEST_INTERVAL_MS = 1000;

export const NAVIGATION_TIMEOUT_MS = 30_000;
export const SETTLE_TIMEOUT_MS = 5_000;
export const BOT_CHALLENGE_RETRY_WAIT_MS = 6_000;

export const MAX_PAGES_PER_TEMPLATE = 3;
/** Art arda bu kadar sayfa bot korumasına takılırsa site taraması durdurulur. */
export const MAX_CONSECUTIVE_BLOCKS = 3;
/** Taranan/planlanan oranı bunun altındaysa skor "güvenilmez" işaretlenir. */
export const MIN_RELIABLE_COVERAGE = 0.5;
/** Ana sayfada ürün linki yoksa açılacak en fazla kategori sayfası (vitrin -> liste -> ürün zinciri). */
export const MAX_CATEGORY_HOPS = 3;

export const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800, isMobile: false },
  { name: 'mobile', width: 390, height: 844, isMobile: true },
] as const;

/**
 * wcag21a, 2.1 AA uyumunun ön koşulu olduğu için eklendi.
 * best-practice: rapora ayrı kategoride girer, skora girmez (wcag.ts ruleCategory).
 */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

export const IMPACT_WEIGHT = { critical: 4, serious: 3, moderate: 2, minor: 1 } as const;
export const FUNNEL_MULTIPLIER = 1.5;
/** Site skorunda şablon ağırlığı: satın alma akışı daha ağır. */
export const FUNNEL_TEMPLATE_WEIGHT = 1.5;

/** Hafif yük: görsel/medya indirilmez. axe alt metni DOM'dan okur, görsel baytına ihtiyaç duymaz. */
export const BLOCKED_RESOURCE_TYPES: ReadonlySet<string> = new Set(['image', 'media']);

export const TOP_FINDINGS_IN_REPORT = 10;
export const MAX_NODE_SAMPLES = 3;
/**
 * IBM ikinci motorunun sayfa başına sert sınırı (enjeksiyon + denetim + XPath çözümleme). Ölçülen tipik süre ~0,2-0,5 sn;
 * sınır patolojik sayfalar için. Kalan site bütçesi daha azsa o kullanılır. Aşılırsa sayfa axe sonucuyla kalır.
 */
export const IBM_PAGE_MAX_MS = 10_000;
/** IBM ile birleştirme için XPath'e çevrilen en fazla axe düğümü (sayfa başına). */
export const MAX_XPATH_RESOLVE_NODES = 2_000;
/** "İncelenmeli" (axe incomplete) kaydı başına raporda tutulan en fazla örnek düğüm. */
export const MAX_NEEDS_REVIEW_SAMPLES = 3;

/** Sayfa başına yükleme sert sınırı (goto + yerleşme + bot doğrulaması beklemesi dahil). */
export const PAGE_LOAD_MAX_MS = 30_000;
/** Kalan site bütçesi bunun altındaysa yeni sayfaya başlanmaz (yarım kalacak iş başlatılmaz). */
export const MIN_PAGE_BUDGET_MS = 5_000;
/** Tarayıcıyı kapatma için en fazla bekleme; Windows'ta 20 sn'yi bulabiliyor (ölçüldü). Aşılırsa beklemeden devam edilir. */
export const BROWSER_CLOSE_MAX_MS = 5_000;

/**
 * Sitemap keşfi (sitemap.ts). Kaynaklar: robots.txt Sitemap satırları; bunlar sayfa vermezse /sitemap.xml ve /sitemap_index.xml.
 * İstek başına 5 sn, toplam 15 sn (keşif bütçesinin en çok %20'si); hız sınırı tarama ile ortak (en fazla 1 istek/sn).
 */
export const SITEMAP_REQUEST_TIMEOUT_MS = 5_000;
export const SITEMAP_TOTAL_BUDGET_MS = 15_000;
/** Sitemap bütçesi keşif süresinin bu oranını geçmez (hızlı modda 60 sn -> 12 sn). */
export const SITEMAP_BUDGET_SHARE = 0.2;
/** Sitemap index'ten izlenecek en fazla alt sitemap. */
export const MAX_CHILD_SITEMAPS = 5;
/** Sitemaplerden toplanacak en fazla sayfa URL'si. */
export const MAX_SITEMAP_URLS = 2_000;
/** Tek sitemap dosyasından alınacak en fazla URL (tek bir ürün sitemap'i tüm kotayı yemesin; şablon çeşitliliği korunur). */
export const MAX_URLS_PER_SITEMAP = 500;
/** Sitemap gövdesi (açılmış hali dahil) için bayt sınırı; 50 MB'lık protokol üst sınırını beklemeyiz. */
export const MAX_SITEMAP_BYTES = 10 * 1024 * 1024;
/** İçerik sitesinde (kurumsal/blog) makale bulunamazsa açılacak en fazla liste/blog sayfası. */
export const MAX_CONTENT_HOPS = 1;
