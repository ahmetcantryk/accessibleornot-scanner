import { z } from 'zod';
import type { ScanMode } from './scan-limits.js';
import type { ViewportName } from './types.js';

/**
 * Görsel kanıt (ekran görüntüsü) için tarayıcıdan bağımsız hesaplar: kırpma alanı, dosya adları,
 * süre bütçesi ve boyut merdiveni. Playwright tarafı shots.ts'te; burası birim testlenir.
 */

/** Öğe çevresinde bırakılan en az kenar boşluğu (px). */
export const SHOT_MARGIN_PX = 24;
/**
 * Bulgu kırpması sabit boyda (CSS px, 16:9): öğe ortada, çevresi görünür ki sayfanın neresi olduğu anlaşılsın.
 * Dar görünümde görünüm genişliğine iner.
 */
export const SHOT_CROP_SIZE = { width: 800, height: 450 } as const;
/** Kırpmalar JPEG; kalite ana sayfa görüntüsünün ilk basamağıyla aynı. */
export const SHOT_JPEG_QUALITY = 80;
/** Ana sayfa görüntüsü hedef boyutu; aşan görüntü merdivenin sonraki basamağıyla yeniden alınır. */
export const HOME_SHOT_TARGET_BYTES = 400_000;
/** API yükleme sınırı (PUT /v1/scan-jobs/:id/assets/:name, 1 MB); aşan görüntü hiç gönderilmez. */
export const MAX_SHOT_BYTES = 1_000_000;
/** Site başına ekran görüntüsü süresi varsayılanı (SCAN_SHOTS_MAX_MS). */
export const DEFAULT_SHOTS_MAX_MS = 20_000;
/**
 * Hızlı modda en çok bu kadar bulgu kırpması. Rapor en kritik 3 bulguyu gösterir ama sıralama bütün sayfalar bitince
 * belli olur; pay bırakılır ki gösterilen bulgunun görüntüsü bulunsun.
 */
export const QUICK_FINDING_SHOTS = 6;
/** Tam modda üst sınır (yükleme süresi ve depolama için emniyet). */
export const FULL_FINDING_SHOTS = 40;
/** Kalan süre bunun altındaysa yeni görüntü denenmez (yarım kalacak işe başlanmaz). */
export const MIN_SHOT_MS = 250;

/**
 * "Tam sayfa" görüntü merdiveni: önce kalite 80 ve uzun sayfa, boyut hedefi aşılırsa daha kısa ve düşük kalite.
 * Uzun e-ticaret ana sayfaları 15 000 px'i bulur; JPEG 80 ile MB'ları aşmasın diye yükseklik kırpılır.
 */
export const HOME_SHOT_LADDER: Readonly<Record<ViewportName, readonly ShotAttempt[]>> = {
  desktop: [
    { quality: 80, maxHeight: 4_000 },
    { quality: 65, maxHeight: 3_000 },
    { quality: 50, maxHeight: 2_000 },
  ],
  mobile: [
    { quality: 80, maxHeight: 6_000 },
    { quality: 65, maxHeight: 4_500 },
    { quality: 50, maxHeight: 3_000 },
  ],
};

export interface ShotAttempt {
  readonly quality: number;
  readonly maxHeight: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type ShotContentType = 'image/jpeg' | 'image/png';

/** Yüklenecek görüntü: ad API'deki deseni karşılar (SHOT_NAME_PATTERN). */
export interface ShotFile {
  readonly name: string;
  readonly contentType: ShotContentType;
  readonly bytes: Uint8Array;
}

/** Rapordaki görüntü anahtarları (ad); yoksa null. API tam URL'yi rapor anahtarıyla kendisi üretir. */
export interface ReportShots {
  readonly home: { readonly desktop: string | null; readonly mobile: string | null };
}

export const EMPTY_REPORT_SHOTS: ReportShots = { home: { desktop: null, mobile: null } };

/** API ile aynı desen (api/src/services/shots.ts): ana sayfa ya da kural kimliğine bağlı kırpma. */
export const SHOT_NAME_PATTERN = /^(home-(desktop|mobile)|f-[a-z0-9-]{1,100})\.(jpg|png)$/;

export const homeShotName = (viewport: ViewportName): string => `home-${viewport}.jpg`;

/** Kural kimliği API deseninde değilse null (görüntü alınmaz). */
export function findingShotName(ruleId: string): string | null {
  const name = `f-${ruleId}.jpg`;
  return SHOT_NAME_PATTERN.test(name) ? name : null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Bir eksende kırpmanın başlangıcı: sığan öğe ortalanır, sığmayanın başı (kenar boşluğuyla) görünür kalır. */
function clipStart(pos: number, size: number, clip: number, viewport: number, margin: number): number {
  const start = size + 2 * margin <= clip ? pos + size / 2 - clip / 2 : pos - margin;
  return Math.floor(clamp(start, 0, viewport - clip));
}

/**
 * Öğe kırpması: öğeyi ortalayan SHOT_CROP_SIZE alanı, görünüm alanına sığdırılır. Koordinatlar görünüm alanına göredir.
 * Öğe boyutsuz ya da tamamen görünüm dışındaysa null.
 */
export function cropClip(el: Rect, viewport: Size, margin: number = SHOT_MARGIN_PX, size: Size = SHOT_CROP_SIZE): Rect | null {
  const values = [el.x, el.y, el.width, el.height, viewport.width, viewport.height];
  if (values.some((v) => !Number.isFinite(v))) return null;
  if (el.width <= 0 || el.height <= 0 || viewport.width < 1 || viewport.height < 1) return null;
  const offscreen = el.x + el.width <= 0 || el.y + el.height <= 0 || el.x >= viewport.width || el.y >= viewport.height;
  if (offscreen) return null;
  const width = Math.floor(Math.min(size.width, viewport.width));
  const height = Math.floor(Math.min(size.height, viewport.height));
  return {
    x: clipStart(el.x, el.width, width, viewport.width, margin),
    y: clipStart(el.y, el.height, height, viewport.height, margin),
    width,
    height,
  };
}

/** Bayt sınırı merdiveni: hedefe ilk sığan basamak; hiçbiri sığmazsa yükleme sınırındaki son basamak, o da yoksa null. */
export async function withinSize(
  take: (attempt: ShotAttempt) => Promise<Uint8Array | null>,
  ladder: readonly ShotAttempt[],
  targetBytes: number = HOME_SHOT_TARGET_BYTES,
  maxBytes: number = MAX_SHOT_BYTES,
): Promise<Uint8Array | null> {
  let last: Uint8Array | null = null;
  for (const attempt of ladder) {
    const bytes = await take(attempt);
    if (bytes === null) break;
    if (bytes.byteLength <= targetBytes) return bytes;
    last = bytes;
  }
  return last !== null && last.byteLength <= maxBytes ? last : null;
}

/**
 * Site başına ekran görüntüsü süresi: yalnız görüntü işlerinde harcanan süre sayılır (tarama süresi değil).
 * Durum kapalı tutulur; dışarıya yalnız okuma ve `spend` açılır.
 */
export interface ShotBudget {
  readonly maxMs: number;
  readonly remainingMs: () => number;
  readonly spentMs: () => number;
  readonly spend: (ms: number) => void;
  readonly exhausted: () => boolean;
}

export function createShotBudget(maxMs: number): ShotBudget {
  let spent = 0;
  const remainingMs = (): number => Math.max(0, maxMs - spent);
  return {
    maxMs,
    remainingMs,
    spentMs: () => spent,
    spend: (ms) => {
      spent += Math.max(0, ms);
    },
    exhausted: () => remainingMs() < MIN_SHOT_MS,
  };
}

export interface ShotsProfile {
  /** 0: görüntü alınmaz. */
  readonly maxMs: number;
  readonly maxFindingShots: number;
}

const ShotsEnvSchema = z.coerce.number().int().min(0).max(120_000).default(DEFAULT_SHOTS_MAX_MS);

/** SCAN_SHOTS_MAX_MS (0 = kapalı); geçersiz değer açık hata verir. Hızlı modda en çok QUICK_FINDING_SHOTS bulgu kırpması. */
export function shotsProfile(mode: ScanMode, env: Readonly<Record<string, string | undefined>> = process.env): ShotsProfile {
  const raw = env.SCAN_SHOTS_MAX_MS;
  const parsed = ShotsEnvSchema.safeParse(raw === undefined || raw.trim() === '' ? undefined : raw);
  if (!parsed.success) throw new Error(`SCAN_SHOTS_MAX_MS geçersiz: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  return { maxMs: parsed.data, maxFindingShots: mode === 'quick' ? QUICK_FINDING_SHOTS : FULL_FINDING_SHOTS };
}
