import { z } from 'zod';
import { MAX_CATEGORY_HOPS, MAX_PAGES_PER_TEMPLATE } from './config.js';
import { scanEngines, type EngineName } from './engines.js';
import { FULL_METRICS_MAX_PAGES } from './metrics.js';
import type { ViewportName } from './types.js';

/**
 * Tarama modları ve site başına sert sınırlar.
 *   full : tüm şablonlar, masaüstü + mobil, en çok SCAN_MAX_PAGES sayfa×görünüm, en çok SCAN_MAX_MS.
 *   quick: ana sayfa + en çok 2 şablon sayfası, yalnız masaüstü, en çok 60 sn; ardından yalnız ana sayfanın hız ölçümü.
 */

export const SCAN_MODES = ['quick', 'full'] as const;
export type ScanMode = (typeof SCAN_MODES)[number];
export const DEFAULT_SCAN_MODE: ScanMode = 'full';
export const ScanModeSchema = z.enum(SCAN_MODES);

export const DEFAULT_SCAN_MAX_MS = 6 * 60_000;
export const DEFAULT_SCAN_MAX_PAGES = 20;
/** Lighthouse metrikleri için axe taramasından AYRI süre bütçesi (axe'den sonra koşar; hızlı modda QUICK_METRICS_MAX_MS ile sınırlı). */
export const DEFAULT_SCAN_METRICS_MAX_MS = 120_000;
/** Hızlı modda Lighthouse yalnız ana sayfayı ölçer (ücretsiz rapordaki hız ve Google puanı); tek ölçüm genelde 15-40 sn. */
export const QUICK_METRICS_PAGES = 1;
export const QUICK_METRICS_MAX_MS = 60_000;
export const QUICK_MAX_MS = 60_000;
/** Hızlı modda ana sayfaya ek en fazla şablon sayfası. */
export const QUICK_TEMPLATE_PAGES = 2;

export interface ScanProfile {
  readonly mode: ScanMode;
  /** axe tarafının süre sınırı (köken çözümleme + keşif + tarama); metrik bütçesi ayrıdır. */
  readonly maxMs: number;
  /** En fazla sayfa×görünüm taraması (raporda `pagesScanned` ile aynı birim). */
  readonly maxPages: number;
  readonly viewports: readonly ViewportName[];
  readonly perTemplate: number;
  readonly maxCategoryHops: number;
  /** Sepet/ödeme yollarını hafif GET ile yokla. */
  readonly probeFunnel: boolean;
  /** Lighthouse ile ölçülecek en fazla sayfa (full: ana sayfa + şablon başına 1, en çok 5; quick: yalnız ana sayfa); 0 = kapalı. */
  readonly metricsPages: number;
  /** Metrik aşamasının ayrı süre bütçesi (axe'den sonra başlar); 0 = kapalı. Site toplamı = maxMs + metricsMaxMs. */
  readonly metricsMaxMs: number;
  /** Kural motorları (SCAN_ENGINES, varsayılan axe + ibm); iki modda da aynı. IBM süresi maxMs içindedir. */
  readonly engines: readonly EngineName[];
  /**
   * Yalnız ana sayfa (araştırma taramaları): sitemap, kategori/içerik atlaması ve sepet yoklaması yok;
   * sayfa kotası görünüm sayısı kadar, Lighthouse yalnız ana sayfa. Varsayılan kapalı.
   */
  readonly homeOnly?: boolean;
  /** Sitemap keşfi (homeOnly'de kapalı). Tanımsız = açık. */
  readonly sitemap?: boolean;
}

const EnvLimitsSchema = z.object({
  SCAN_MAX_MS: z.coerce.number().int().min(10_000).max(30 * 60_000).default(DEFAULT_SCAN_MAX_MS),
  SCAN_MAX_PAGES: z.coerce.number().int().min(1).max(100).default(DEFAULT_SCAN_MAX_PAGES),
  SCAN_METRICS_MAX_MS: z.coerce.number().int().min(0).max(10 * 60_000).default(DEFAULT_SCAN_METRICS_MAX_MS),
});
export type EnvLimits = z.infer<typeof EnvLimitsSchema>;

/** Ortamdan SCAN_MAX_MS / SCAN_MAX_PAGES / SCAN_METRICS_MAX_MS okur; geçersiz değer açık hata verir (sessizce varsayılana dönmez). */
export function envLimits(env: Readonly<Record<string, string | undefined>> = process.env): EnvLimits {
  const blankToUndefined = (v: string | undefined): string | undefined => (v === undefined || v.trim() === '' ? undefined : v);
  const parsed = EnvLimitsSchema.safeParse({
    SCAN_MAX_MS: blankToUndefined(env.SCAN_MAX_MS),
    SCAN_MAX_PAGES: blankToUndefined(env.SCAN_MAX_PAGES),
    SCAN_METRICS_MAX_MS: blankToUndefined(env.SCAN_METRICS_MAX_MS),
  });
  if (!parsed.success) throw new Error(`Tarama sınırı geçersiz: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}

export function scanProfile(mode: ScanMode, limits: EnvLimits = envLimits(), engines: readonly EngineName[] = scanEngines()): ScanProfile {
  if (mode === 'quick') {
    return {
      mode,
      maxMs: Math.min(QUICK_MAX_MS, limits.SCAN_MAX_MS),
      maxPages: Math.min(1 + QUICK_TEMPLATE_PAGES, limits.SCAN_MAX_PAGES),
      viewports: ['desktop'],
      perTemplate: 1,
      maxCategoryHops: 1,
      probeFunnel: false,
      metricsPages: QUICK_METRICS_PAGES,
      metricsMaxMs: Math.min(QUICK_METRICS_MAX_MS, limits.SCAN_METRICS_MAX_MS),
      engines,
    };
  }
  return {
    mode,
    maxMs: limits.SCAN_MAX_MS,
    maxPages: limits.SCAN_MAX_PAGES,
    viewports: ['desktop', 'mobile'],
    perTemplate: MAX_PAGES_PER_TEMPLATE,
    maxCategoryHops: MAX_CATEGORY_HOPS,
    probeFunnel: true,
    metricsPages: FULL_METRICS_MAX_PAGES,
    metricsMaxMs: limits.SCAN_METRICS_MAX_MS,
    engines,
  };
}

/** SCAN_HOME_ONLY=1|true|on: araştırma taramaları için yalnız ana sayfa. */
export function homeOnlyEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const value = env.SCAN_HOME_ONLY?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on';
}

/** Profili yalnız ana sayfaya daraltır (görünümler korunur: full'de masaüstü + mobil). */
export function homeOnlyProfile(profile: ScanProfile): ScanProfile {
  return {
    ...profile,
    homeOnly: true,
    sitemap: false,
    maxPages: Math.min(profile.maxPages, profile.viewports.length),
    perTemplate: 1,
    maxCategoryHops: 0,
    probeFunnel: false,
    metricsPages: Math.min(profile.metricsPages, 1),
  };
}

/** Site taramasının toplam süre üst sınırı: axe + ayrı metrik bütçesi. */
export const totalMaxMs = (profile: ScanProfile): number => profile.maxMs + profile.metricsMaxMs;

/**
 * Profilin toplam süresini dışarıdan gelen bir üst sınırla (ör. runner'ın kalan süresi) daraltır.
 * axe önceliklidir: önce metrik bütçesi kısılır, yetmezse axe süresi.
 */
export function withMaxMs(profile: ScanProfile, ceilingMs: number): ScanProfile {
  if (ceilingMs >= totalMaxMs(profile)) return profile;
  const maxMs = Math.max(1_000, Math.min(profile.maxMs, ceilingMs));
  return { ...profile, maxMs, metricsMaxMs: Math.max(0, Math.min(profile.metricsMaxMs, ceilingMs - maxMs)) };
}

/** Metrik aşaması koşmayacaksa rapora düşecek not; koşacaksa null. */
export function metricsDisabledNote(profile: ScanProfile, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  if (!metricsEnabled(env) || profile.metricsPages <= 0) return 'Metrik ölçümü kapalı.';
  if (profile.metricsMaxMs <= 0) return 'Metrik ölçümü için süre bütçesi yok.';
  return null;
}

/** SCAN_METRICS=0|off|false Lighthouse ölçümünü kapatır (ör. yalnız axe gereken hata ayıklama koşuları). Varsayılan açık. */
export function metricsEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const value = env.SCAN_METRICS?.trim().toLowerCase();
  return !(value === '0' || value === 'off' || value === 'false');
}

