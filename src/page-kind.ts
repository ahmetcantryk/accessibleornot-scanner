import type { PageCandidate, Template } from './types.js';

/**
 * Sayfa türü (genel şablon). `Template` rapor/API sözleşmesidir ve 6 değerle sabittir (api TEMPLATE_KINDS);
 * `PageKind` onun ince ayrıntısıdır: keşif, seçim ve kapsam raporu bunu kullanır, rapordaki şablon `kindToTemplate` ile türetilir.
 * E-ticaret türleri (product, category, cart, checkout, account) aynen korunur.
 */
export const PAGE_KINDS = [
  'home',
  'product',
  'category',
  'cart',
  'checkout',
  'account',
  'form',
  'search',
  'listing',
  'blog-index',
  'content',
  'docs',
  'legal',
  'media',
  'other',
] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/**
 * Seçim önceliği (planlama ve hızlı mod): ana sayfa > satın alma yolculuğu > form/giriş > arama > liste > içerik > ...
 * Sıra, süre sınırı planın kuyruğunu kestiğinde neyin feda edileceğini belirler.
 */
export const KIND_PRIORITY: readonly PageKind[] = [
  'home',
  'product',
  'category',
  'cart',
  'checkout',
  'account',
  'form',
  'search',
  'listing',
  'blog-index',
  'content',
  'docs',
  'media',
  'legal',
  'other',
];

/** Hızlı modda (ana sayfa + 2) aday olabilecek türler: tanımsız "other" ve yasal metinler seçilmez. */
export const QUICK_KIND_PRIORITY: readonly PageKind[] = KIND_PRIORITY.filter((k) => k !== 'home' && k !== 'other' && k !== 'legal');

const KIND_TO_TEMPLATE: Readonly<Record<PageKind, Template>> = {
  home: 'other',
  product: 'product',
  category: 'category',
  cart: 'cart',
  checkout: 'checkout',
  account: 'account',
  form: 'other',
  search: 'other',
  listing: 'other',
  'blog-index': 'other',
  content: 'other',
  docs: 'other',
  legal: 'other',
  media: 'other',
  other: 'other',
};

export const kindToTemplate = (kind: PageKind): Template => KIND_TO_TEMPLATE[kind];

export const PAGE_KIND_LABEL_TR: Readonly<Record<PageKind, string>> = {
  home: 'Ana sayfa',
  product: 'Ürün',
  category: 'Kategori',
  cart: 'Sepet',
  checkout: 'Ödeme',
  account: 'Giriş/Hesap',
  form: 'Form/İletişim',
  search: 'Arama',
  listing: 'Liste',
  'blog-index': 'Blog dizini',
  content: 'İçerik/Makale',
  docs: 'Dokümantasyon/Yardım',
  legal: 'Yasal metin',
  media: 'Medya',
  other: 'Diğer',
};

/** Adayın nereden geldiği (PageCandidate.source'tan ayrıntılı; sitemap rapor sözleşmesinde "link" görünür). */
export type CandidateOrigin = 'home' | 'link' | 'sitemap' | 'probe';

/** Keşfin ürettiği aday: rapor sözleşmesindeki PageCandidate + tür ve köken. PageCandidate yerine geçebilir. */
export interface KindedCandidate extends PageCandidate {
  readonly kind: PageKind;
  readonly via: CandidateOrigin;
}

const isPageKind = (v: unknown): v is PageKind => typeof v === 'string' && (PAGE_KINDS as readonly string[]).includes(v);

/** Adayın türü: keşiften geldiyse `kind`, eski/sade adayda şablon ve kaynaktan türetilir. */
export function kindOf(candidate: PageCandidate): PageKind {
  const kind: unknown = (candidate as Partial<KindedCandidate>).kind;
  if (isPageKind(kind)) return kind;
  if (candidate.source === 'home') return 'home';
  return candidate.template;
}

export const emptyKindCounts = (): Record<PageKind, number> =>
  Object.fromEntries(PAGE_KINDS.map((k) => [k, 0])) as Record<PageKind, number>;
