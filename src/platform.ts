import type { Platform } from './types.js';

const SIGNALS: readonly (readonly [Platform, RegExp])[] = [
  ['shopify', /cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i],
  ['woocommerce', /woocommerce|wc-block|\/wp-content\/plugins\/woocommerce/i],
  ['shopware', /data-shopware|sw-plugin|\/bundles\/storefront\/|shopware/i],
  ['ikas', /cdn\.myikas\.com|ikas\.(com|io)|__ikas/i],
  ['ticimax', /static\.ticimax\.cloud|ticimax/i],
  ['akinon', /akinoncloud\.com|akinoncdn\.com/i],
];

/** HTML içindeki altyapı izlerinden e-ticaret platformunu tahmin eder. */
export function detectPlatform(html: string): Platform {
  const match = SIGNALS.find(([, re]) => re.test(html));
  return match ? match[0] : 'unknown';
}
