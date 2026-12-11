import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyUrl } from './classify.js';
import { pickRepresentatives, canonicalize } from './select.js';
import { wcagCriteriaFromTags } from './wcag.js';

const c = (u: string, p: Parameters<typeof classifyUrl>[1] = 'unknown') => classifyUrl(new URL(u), p);

test('Shopify desenleri', () => {
  assert.equal(c('https://x.com/products/red-shirt'), 'product');
  assert.equal(c('https://x.com/collections/sale'), 'category');
  assert.equal(c('https://x.com/cart'), 'cart');
  assert.equal(c('https://x.com/checkouts/abc123'), 'checkout');
  assert.equal(c('https://x.com/account/login'), 'account');
});

test('WooCommerce ve Shopware desenleri', () => {
  assert.equal(c('https://x.com/product/kazak/'), 'product');
  assert.equal(c('https://x.com/product-category/kadin/'), 'category');
  assert.equal(c('https://x.com/sepet/'), 'cart');
  assert.equal(c('https://x.com/odeme/'), 'checkout');
  assert.equal(c('https://x.com/my-account/'), 'account');
  assert.equal(c('https://x.com/checkout/cart'), 'cart');
  assert.equal(c('https://x.com/checkout/confirm'), 'checkout');
});

test('TR yaygın desenleri ve yerel önekler', () => {
  assert.equal(c('https://x.com/tr-TR/TR/kadin-elbise-p-123456'), 'product');
  assert.equal(c('https://x.com/kadin-ceket-c-1234'), 'category');
  assert.equal(c('https://x.com/c/kadin'), 'category');
  assert.equal(c('https://x.com/p/abc'), 'product');
  assert.equal(c('https://x.com/sepetim'), 'cart');
  assert.equal(c('https://x.com/hesabim/siparislerim'), 'account');
  assert.equal(c('https://x.com/kurumsal/hakkimizda'), 'other');
  assert.equal(c('https://x.com/'), 'other');
  assert.equal(c('https://x.com/katalog.pdf'), 'skip');
});

test('LCW desenleri (gerçek taramadan)', () => {
  assert.equal(c('https://www.lcw.com/bisiklet-yaka-kadin-body-siyah-o-5284581'), 'product');
  assert.equal(c('https://www.lcw.com/mvc/kadin-basic-tisort-body'), 'category');
  assert.equal(c('https://www.lcw.com/katalog/kadin-basic'), 'category');
  assert.equal(c('https://www.lcw.com/statik/cookiepolitikasi'), 'other');
  assert.equal(c('https://www.lcw.com/siparis-takip'), 'other');
  assert.equal(c('https://www.lcw.com/sepetim'), 'cart');
});

test('ikas kök slug ürünü', () => {
  assert.equal(c('https://x.com/oversize-pamuklu-basic-tisort', 'ikas'), 'product');
  assert.equal(c('https://x.com/kadin', 'ikas'), 'category');
});

test('canonicalize yalnızca aynı siteyi kabul eder ve hash/sorgu atar', () => {
  const origin = new URL('https://www.x.com');
  assert.equal(canonicalize('/a?utm=1#h', origin)?.toString(), 'https://www.x.com/a');
  assert.equal(canonicalize('https://x.com/b', origin)?.toString(), 'https://x.com/b');
  assert.equal(canonicalize('https://other.com/b', origin), null);
  assert.equal(canonicalize('mailto:a@x.com', origin), null);
});

test('pickRepresentatives farklı bölümlerden seçer', () => {
  const picked = pickRepresentatives(
    ['https://x.com/kadin/a', 'https://x.com/kadin/b', 'https://x.com/erkek/a', 'https://x.com/cocuk/a'],
    3,
  );
  assert.deepEqual(picked, ['https://x.com/kadin/a', 'https://x.com/erkek/a', 'https://x.com/cocuk/a']);
});

test('WCAG etiketleri ölçüt numarasına çevrilir', () => {
  assert.deepEqual(wcagCriteriaFromTags(['wcag2aa', 'wcag143', 'wcag1410', 'best-practice']), ['1.4.3', '1.4.10']);
});
