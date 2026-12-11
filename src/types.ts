import type { EngineName } from './engines.js';

export const TEMPLATES = ['product', 'category', 'cart', 'checkout', 'account', 'other'] as const;
export type Template = (typeof TEMPLATES)[number];
export const FUNNEL_TEMPLATES: ReadonlySet<Template> = new Set<Template>(['cart', 'checkout']);
export const CORE_TEMPLATES: readonly Template[] = ['product', 'category', 'cart', 'checkout', 'account'];

export const TEMPLATE_LABEL_TR: Readonly<Record<Template, string>> = {
  product: 'Ürün',
  category: 'Kategori',
  cart: 'Sepet',
  checkout: 'Ödeme',
  account: 'Hesap',
  other: 'Diğer',
};

export type Impact = 'critical' | 'serious' | 'moderate' | 'minor';
export type Platform = 'shopify' | 'woocommerce' | 'ikas' | 'ticimax' | 'shopware' | 'akinon' | 'unknown';
export type ViewportName = 'desktop' | 'mobile';

export interface PageCandidate {
  readonly url: string;
  readonly template: Template;
  /** home: ana sayfa, link: ana sayfa/kategori linki, probe: platform desenine göre yoklanan yol. */
  readonly source: 'home' | 'link' | 'probe';
}

export interface RobotsSummary {
  readonly status: 'ok' | 'missing' | 'unreachable';
  readonly crawlDelaySec: number | null;
  readonly homeAllowed: boolean;
}

export interface DiscoveryResult {
  readonly origin: string;
  readonly platform: Platform;
  readonly robots: RobotsSummary;
  readonly homeStatus: 'ok' | 'blocked' | 'error';
  readonly linksFound: number;
  readonly candidatesByTemplate: Readonly<Record<Template, number>>;
  readonly selected: readonly PageCandidate[];
  readonly skippedByRobots: readonly string[];
  readonly requestsMade: number;
  readonly notes: readonly string[];
}

export interface NodeSample {
  readonly target: string;
  readonly html: string;
  readonly failureSummary: string;
}

/**
 * wcag: kural WCAG 2.x A/AA düzey etiketi taşıyor; skora ve özetin "en kritik" listesine girer.
 * best-practice: axe en iyi uygulama kuralı; raporda ayrı sayılır, skoru etkilemez.
 */
export type RuleCategory = 'wcag' | 'best-practice';

/**
 * Bulgunun motor kaynağı ve skora girişi (ADR-0005 §4.1). Sayfa ihlali, rapor bulgusu ve sayfa bulgusunda ortak.
 *   engines: ["axe"] | ["axe","ibm"] (aynı öğe + aynı WCAG ölçütünde iki motor) | ["ibm"] (IBM'e özgü).
 *   confirmedBy: engines.length (2 = "2 motor doğruladı").
 *   scoreEligible: axe WCAG kuralı true; best-practice ve IBM'e özgü false (IBM kalibrasyona kadar skor dışı).
 */
export interface EngineProvenance {
  readonly engines: readonly EngineName[];
  readonly confirmedBy: number;
  readonly scoreEligible: boolean;
}

export interface RuleViolation extends EngineProvenance {
  /** Rapor kimliği: axe kural kimliği ya da "ibm-" + IBM kural kimliği (API deseni ^[a-z0-9-]+$). */
  readonly ruleId: string;
  /** Motorun özgün kural kimliği (axe: ruleId ile aynı; IBM: ör. input_label_exists). */
  readonly engineRuleId: string;
  readonly impact: Impact;
  readonly category: RuleCategory;
  /** Motorun İngilizce kısa başlığı (axe `help`; IBM kural mesajı "group"). */
  readonly help: string;
  /** Motorun İngilizce açıklaması (axe `description`; IBM: ilk sonucun somut mesajı, başlıkla aynıysa boş). */
  readonly description: string;
  readonly helpUrl: string;
  readonly wcag: readonly string[];
  readonly nodeCount: number;
  /** İki motorun aynı öğe + aynı ölçütte bulduğu düğüm sayısı (yalnız axe kurallarında > 0 olabilir). */
  readonly confirmedNodes: number;
  readonly samples: readonly NodeSample[];
}

/** İkinci motorun sayfa×görünüm koşusu. disabled: SCAN_ENGINES'te yok; skipped: sayfa taranamadı ya da süre bitti. */
export interface IbmRun {
  readonly status: 'ok' | 'disabled' | 'skipped' | 'error' | 'timeout';
  /** Enjeksiyon + denetim + XPath çözümleme süresi. */
  readonly durationMs: number;
  /** IBM VIOLATION + FAIL sonucu (kırpılmadan önce). */
  readonly issues: number;
  /** WCAG ölçütüne bağlanmadığı için alınmayan sonuç. */
  readonly nonWcag: number;
  /** axe ile aynı öğe + ölçütte örtüşen sonuç. */
  readonly confirmed: number;
  /** IBM'e özgü bulgulara giren öğe. */
  readonly ibmOnlyNodes: number;
  readonly error: string | null;
}

export interface EngineRuns {
  /** axe çalışma süresi (enjeksiyon dahil); taranamayan sayfada 0. */
  readonly axeMs: number;
  readonly ibm: IbmRun;
}

/**
 * Sayfa×görünüm süre kırılımı, ms (page-timing.ts; backlog #69).
 * Fazlar totalMs'e tam eşit toplanmaz: XPath dışı birleştirme, skor/sonuç kurma ve hata yolundaki yarım motor
 * çalışması hiçbir faza yazılmaz (yerel ölçümde fark %1'in altında). Sayfa limiti hesabında totalMs esas alınır.
 */
export interface PageTiming {
  /** Hız sınırı beklemesi. */
  readonly waitMs: number;
  /** goto + yerleşme + bot doğrulaması (bekleme hariç). */
  readonly navMs: number;
  /** Başlık okuma + çerez bannerı kapatma. */
  readonly consentMs: number;
  readonly axeMs: number;
  /** IBM denetimi + birleştirme için XPath çözümleme. */
  readonly ibmMs: number;
  /** Ana sayfa görüntüsü + bulgu kırpmaları. */
  readonly shotsMs: number;
  /** durationMs + shotsMs. */
  readonly totalMs: number;
}

/** skipped: devre kesici (art arda engel) nedeniyle hiç istenmedi. */
export type PageStatus = 'scanned' | 'blocked' | 'error' | 'skipped';

export interface PageScan {
  readonly url: string;
  readonly finalUrl: string;
  /** Sayfa başlığı: boş sepet / giriş kapısı gibi "aynı içerik" durumlarını fark etmek için. */
  readonly title: string;
  readonly template: Template;
  readonly viewport: ViewportName;
  readonly status: PageStatus;
  readonly httpStatus: number | null;
  readonly error: string | null;
  readonly consentBanner: 'none' | 'dismissed' | 'present-not-dismissed';
  /** Yalnız WCAG kategorisindeki geçen kurallar (skor paydası). */
  readonly passedRules: number;
  /** Geçen best-practice kuralları (bilgi amaçlı; skora girmez). */
  readonly passedBestPracticeRules: number;
  /** axe "incomplete" (incelenmeli) kural sayısı; WCAG + best-practice. */
  readonly incompleteRules: number;
  readonly violations: readonly RuleViolation[];
  /** axe "incomplete" sonuçları: otomatik karar verilemeyen, insan incelemesi gereken düğümler. */
  readonly incomplete: readonly IncompleteRule[];
  /** Motor süreleri ve IBM koşu durumu (süre etkisi ölçümü). */
  readonly engineRuns: EngineRuns;
  /** Hız sınırı beklemesi + yükleme + motorlar (görüntü süresi hariç). */
  readonly durationMs: number;
  /** Süre kırılımı; eski raporlarda ve devre kesici atlamalarında yok (geriye uyumlu). */
  readonly timing?: PageTiming;
}

export interface IncompleteSample {
  readonly target: string;
  readonly html: string;
}

export interface IncompleteRule {
  readonly ruleId: string;
  readonly impact: Impact;
  readonly category: RuleCategory;
  readonly help: string;
  readonly nodeCount: number;
  readonly samples: readonly IncompleteSample[];
}

export interface Finding extends EngineProvenance {
  readonly ruleId: string;
  readonly engineRuleId: string;
  readonly impact: Impact;
  readonly category: RuleCategory;
  readonly help: string;
  readonly helpUrl: string;
  readonly wcag: readonly string[];
  readonly templates: readonly Template[];
  readonly pages: readonly string[];
  readonly viewports: readonly ViewportName[];
  readonly nodeCount: number;
  readonly inFunnel: boolean;
  readonly priority: number;
  /** İki motorun aynı öğe + ölçütte bulduğu düğüm toplamı. */
  readonly confirmedNodes: number;
  readonly samples: readonly NodeSample[];
  /** Türkçe başlık/açıklama (rule-text-tr). IBM kuralında metin yoksa başlık = IBM İngilizce mesajı + " (IBM)", açıklama boş. */
  readonly titleTr: string;
  readonly descriptionTr: string;
  /**
   * İngilizce başlık/açıklama (EN rapor; API findings[].titleEn/descriptionEn). axe: help/description;
   * IBM'e özgü: IBM kural mesajı / ilk sonucun mesajı. Aynı kuralda iki motor buluşursa axe metni önceliklidir.
   */
  readonly titleEn: string;
  readonly descriptionEn: string;
  /**
   * İlk hedef öğenin kırpılmış görüntüsünün adı (ör. "f-image-alt.jpg"); yüklenmediyse ya da alınamadıysa null.
   * Yalnız skora giren (axe WCAG) bulgularda dolabilir. Eski raporlarda alan yok.
   */
  readonly shotKey?: string | null;
}

export interface TemplateSummary {
  readonly template: Template;
  readonly pagesScanned: number;
  readonly score: number | null;
  /** Yalnız WCAG kategorisi (skorla tutarlı). */
  readonly violationRules: number;
  readonly violationNodes: number;
  /** İhlal edilen best-practice kural sayısı (skora girmez). */
  readonly bestPracticeRules: number;
}

export interface NeedsReviewSample {
  readonly url: string;
  readonly selector: string;
  readonly html: string;
}

/** Kural bazında birleşmiş "incelenmeli" (axe incomplete) kaydı. */
export interface NeedsReviewItem {
  readonly ruleId: string;
  readonly impact: Impact;
  readonly category: RuleCategory;
  readonly templates: readonly Template[];
  /** Tüm sayfa×görünüm taramalarında incelenmeli düğüm sayısı toplamı. */
  readonly count: number;
  /** En fazla MAX_NEEDS_REVIEW_SAMPLES; aynı sayfa+seçici tekrarlanmaz. */
  readonly samples: readonly NeedsReviewSample[];
  readonly titleTr: string;
  readonly descriptionTr: string;
}

export interface PageFindingSample {
  readonly selector: string;
  readonly html: string;
}

/** Sayfa×görünüm başına sade bulgu görünümü (report.pages[].findings); ihlaller, kural başına bir kayıt. */
export interface PageFinding extends EngineProvenance {
  readonly ruleId: string;
  readonly impact: Impact;
  readonly category: RuleCategory;
  /** Bu sayfadaki ihlalli düğüm sayısı. */
  readonly count: number;
  /** En fazla MAX_NODE_SAMPLES (3); boyut sınırında ilk kırpılan alan. */
  readonly samples: readonly PageFindingSample[];
}

/** Rapordaki sayfa kaydı: tarama sonucu + garanti edilen `findings` alanı (taranamayan sayfada boş dizi). */
export interface ReportPage extends PageScan {
  readonly findings: readonly PageFinding[];
}
