import { describe, expect, it } from 'vitest';
import { classifyKind, classifyUrl, type SiteType } from '../src/classify.js';
import { kindOf, kindToTemplate, type PageKind } from '../src/page-kind.js';
import { detectSiteType, EMPTY_SIGNALS, kindFromAnchorText, refineKind } from '../src/page-signals.js';
import type { Platform } from '../src/types.js';

const kind = (path: string, siteType: SiteType = 'generic', platform: Platform = 'unknown'): PageKind | 'skip' =>
  classifyKind(new URL(`https://site.com${path}`), platform, siteType).kind;

describe('genel şablon sınıflandırması (URL deseni)', () => {
  const cases: readonly (readonly [string, PageKind | 'skip'])[] = [
    ['/', 'home'],
    ['/tr', 'home'],
    ['/iletisim', 'form'],
    ['/kurumsal/iletisim', 'form'],
    ['/contact-us', 'form'],
    ['/pages/contact', 'form'],
    ['/teklif-al', 'form'],
    ['/siparis-takip', 'form'],
    ['/search', 'search'],
    ['/arama', 'search'],
    ['/giris', 'account'],
    ['/en/login', 'account'],
    ['/uye-ol', 'account'],
    ['/kvkk-aydinlatma-metni', 'legal'],
    ['/gizlilik-politikasi', 'legal'],
    ['/statik/cookiepolitikasi', 'legal'],
    ['/legal/terms', 'legal'],
    ['/mesafeli-satis-sozlesmesi', 'legal'],
    ['/erisilebilirlik-beyani', 'legal'],
    ['/accessibility-checker', 'content'],
    ['/blog', 'blog-index'],
    ['/haberler', 'blog-index'],
    ['/blogs/news', 'blog-index'],
    ['/blog/erisilebilirlik-rehberi', 'content'],
    ['/haber/ekonomi-gundemi-1234567', 'content'],
    ['/2026/10/eaa-nedir', 'content'],
    ['/hizmetler/web-tasarim', 'content'],
    ['/hakkimizda', 'content'],
    ['/blog/category/duyurular', 'listing'],
    ['/tag/erisilebilirlik', 'listing'],
    ['/blog/page/2', 'listing'],
    ['/hizmetler', 'listing'],
    ['/docs/getting-started', 'docs'],
    ['/sss', 'docs'],
    ['/yardim/iade', 'docs'],
    ['/galeri', 'media'],
    ['/videolar/tanitim', 'media'],
    ['/katalog.pdf', 'skip'],
    ['/wp-json/wp/v2/posts', 'skip'],
    ['/feed', 'skip'],
  ];
  it.each(cases)('%s -> %s', (path, expected) => {
    expect(kind(path)).toBe(expected);
  });

  it('genel sitede eşleşmeyen slug içeriktir; e-ticaret sitesinde kategori (eski davranış)', () => {
    expect(kind('/vizyonumuz', 'generic')).toBe('content');
    expect(classifyKind(new URL('https://site.com/vizyonumuz'), 'unknown', 'generic').strong).toBe(false);
    expect(kind('/kadin', 'ecommerce')).toBe('category');
    expect(kind('/oversize-pamuklu-basic-tisort', 'ecommerce', 'ikas')).toBe('product');
  });

  it('e-ticaret şablonları korunur ve genel kurallar ürünü yutmaz', () => {
    expect(kind('/products/red-shirt', 'ecommerce')).toBe('product');
    expect(kind('/urun/iletisim-kablosu', 'ecommerce')).toBe('product');
    expect(kind('/collections/sale', 'ecommerce')).toBe('category');
    expect(kind('/checkout/cart', 'ecommerce')).toBe('cart');
    expect(kind('/odeme', 'ecommerce')).toBe('checkout');
    expect(kind('/hesabim/siparislerim', 'ecommerce')).toBe('account');
    expect(kind('/c/iletisim-cihazlari', 'ecommerce')).toBe('category');
  });

  it('rapor şablonu 6 değerde kalır (API sözleşmesi): genel türler "other", giriş "account"', () => {
    expect(kindToTemplate('form')).toBe('other');
    expect(kindToTemplate('content')).toBe('other');
    expect(kindToTemplate('home')).toBe('other');
    expect(kindToTemplate('account')).toBe('account');
    expect(classifyUrl(new URL('https://x.com/iletisim'))).toBe('other');
    expect(classifyUrl(new URL('https://x.com/blog/yazi'))).toBe('other');
  });

  it('eski aday (kind alanı yok) şablon ve kaynaktan türetilir', () => {
    expect(kindOf({ url: 'https://x.com/', template: 'other', source: 'home' })).toBe('home');
    expect(kindOf({ url: 'https://x.com/p/1', template: 'product', source: 'link' })).toBe('product');
    expect(kindOf({ url: 'https://x.com/a', template: 'other', source: 'link' })).toBe('other');
  });
});

describe('sayfa işaretleri ve link metni', () => {
  it('zayıf tahmin işaretlerle düzeltilir: şifre alanı -> giriş, çok alanlı form -> form, çok article -> liste, tek article -> içerik', () => {
    const weak = { kind: 'content' as const, strong: false };
    expect(refineKind(weak, { ...EMPTY_SIGNALS, passwordFields: 1 })).toBe('account');
    expect(refineKind(weak, { ...EMPTY_SIGNALS, forms: 1, formFields: 4 })).toBe('form');
    expect(refineKind(weak, { ...EMPTY_SIGNALS, articles: 12, h1: 1 })).toBe('listing');
    expect(refineKind({ kind: 'category', strong: false }, { ...EMPTY_SIGNALS, articles: 1, h1: 1 })).toBe('content');
  });

  it('açık desenli e-ticaret/yasal türlerine işaret dokunmaz', () => {
    expect(refineKind({ kind: 'product', strong: true }, { ...EMPTY_SIGNALS, formFields: 5 })).toBe('product');
    expect(refineKind({ kind: 'legal', strong: true }, { ...EMPTY_SIGNALS, articles: 5 })).toBe('legal');
    expect(refineKind({ kind: 'home', strong: true }, { ...EMPTY_SIGNALS, passwordFields: 1 })).toBe('home');
  });

  it('link metni ipucu', () => {
    expect(kindFromAnchorText('  İletişim ')).toBe('form');
    expect(kindFromAnchorText('Giriş Yap')).toBe('account');
    expect(kindFromAnchorText('KVKK Aydınlatma Metni')).toBe('legal');
    expect(kindFromAnchorText('Yeni sezon ürünlerini keşfedin')).toBeNull();
  });

  it('site tipi: platform, ticaret işareti ya da açık e-ticaret linkleri', () => {
    expect(detectSiteType('shopify', EMPTY_SIGNALS, 1)).toBe('ecommerce');
    // Platform izi tek başına yetmez: içerik sitesinde metinde "WooCommerce" geçmesi yanlış pozitif verir.
    expect(detectSiteType('woocommerce', EMPTY_SIGNALS, 0)).toBe('generic');
    expect(detectSiteType('unknown', { ...EMPTY_SIGNALS, commerce: true }, 0)).toBe('ecommerce');
    expect(detectSiteType('unknown', EMPTY_SIGNALS, 3)).toBe('ecommerce');
    expect(detectSiteType('unknown', EMPTY_SIGNALS, 1)).toBe('generic');
  });
});
