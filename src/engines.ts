import { createRequire } from 'node:module';
import { z } from 'zod';
import type { EngineRuns, IbmRun } from './types.js';

/**
 * Kural motorları (ADR-0005 §4.1): axe-core skor motorudur ve her zaman çalışır; IBM Equal Access
 * (accessibility-checker-engine, Apache-2.0) ikinci motordur, bulguları kalibrasyona kadar skora girmez.
 * SCAN_ENGINES=axe,ibm (varsayılan ikisi). axe çıkarılamaz: skor, öncelik ve Türkçe rehber axe kurallarına bağlı.
 */

export const ENGINE_NAMES = ['axe', 'ibm'] as const;
export type EngineName = (typeof ENGINE_NAMES)[number];
export const DEFAULT_ENGINES: readonly EngineName[] = ENGINE_NAMES;

const EngineListSchema = z
  .array(z.enum(ENGINE_NAMES))
  .min(1)
  .refine((list) => list.includes('axe'), { message: 'axe zorunlu (skor motoru); örnek: SCAN_ENGINES=axe ya da axe,ibm' });

/** SCAN_ENGINES ortam değişkeni: virgülle ayrılmış motor listesi. Boşsa varsayılan; geçersizse açık hata (sessizce varsayılana dönmez). */
export function scanEngines(env: Readonly<Record<string, string | undefined>> = process.env): readonly EngineName[] {
  const raw = env.SCAN_ENGINES?.trim();
  if (!raw) return DEFAULT_ENGINES;
  const items = [...new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter((s) => s !== ''))];
  const parsed = EngineListSchema.safeParse(items);
  if (!parsed.success) throw new Error(`SCAN_ENGINES geçersiz ("${raw}"): ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  // Sıra sabit: axe önce (rapor ve sürüm dizesi kararlı kalsın).
  return ENGINE_NAMES.filter((e) => parsed.data.includes(e));
}

const require = createRequire(import.meta.url);
const versionOf = (pkg: string): string => (require(`${pkg}/package.json`) as { version: string }).version;

/** Kurulu paket sürümleri (raporda tool.engines; motor sürümü dizesinde axe). */
export const AXE_VERSION = versionOf('axe-core');
export const IBM_ENGINE_VERSION = versionOf('accessibility-checker-engine');

/** IBM koşmadığında (kapalı, sayfa taranamadı, süre yok) ya da hata verdiğinde sayfa koşu kaydı. */
export const ibmRunOf = (status: IbmRun['status'], durationMs = 0, error: string | null = null): IbmRun => ({
  status,
  durationMs,
  issues: 0,
  nonWcag: 0,
  confirmed: 0,
  ibmOnlyNodes: 0,
  error,
});

/** Taranamayan sayfanın motor kaydı. */
export const ENGINE_RUNS_NOT_RUN: EngineRuns = { axeMs: 0, ibm: ibmRunOf('skipped') };
