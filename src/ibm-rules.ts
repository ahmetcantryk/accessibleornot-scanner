import { createRequire } from 'node:module';
import type { Impact } from './types.js';

/**
 * IBM Equal Access kural meta verisi (accessibility-checker-engine, ace-node.js; sayfaya enjekte edilen ace.js ile aynı sürüm).
 * Kural -> WCAG ölçütü eşlemesi IBM'in kendi "WCAG_2_2" kural kümesinden okunur (checkpoint.num + rules[].id + reasonCodes).
 * Elle tutulan tablo yok: IBM sürümü değişince eşleme de kendiliğinden güncellenir (Renovate + fixture kıyası).
 */

/** Taramada kullanılan IBM kural kümesi: WCAG 2.2 A/AA. IBM_Accessibility, WCAG dışı IBM ek gereksinimlerini (HTML/ARIA geçerliliği,
 *  landmark içinde içerik vb.) de VIOLATION sayıyor; bunlar WCAG ihlali olarak raporlanmamalı. */
export const IBM_POLICY = 'WCAG_2_2';
/** Yardım sayfası kökü; helpMap yolu (ör. /en-US/input_label_exists.html) eklenir. */
export const IBM_HELP_BASE = 'https://able.ibm.com/rules/archives/latest/doc';
/** IBM kural kimliğinin rapordaki öneki: API kural kimliği deseni ^[a-z0-9-]{1,100}$ (alt çizgi/büyük harf kabul etmiyor). */
export const IBM_RULE_PREFIX = 'ibm-';

type RulePolicy = 'VIOLATION' | 'RECOMMENDATION' | 'INFORMATION';
interface CheckpointRule { readonly id: string; readonly reasonCodes?: readonly string[]; readonly level: RulePolicy; readonly toolkitLevel: string }
interface Checkpoint { readonly num: string; readonly wcagLevel: string; readonly rules?: readonly CheckpointRule[] }
interface Guideline { readonly id: string; readonly checkpoints: readonly Checkpoint[] }
interface AceNode {
  Checker: new () => {
    getGuidelines(): Guideline[];
    engine: { nlsMap: Record<string, Record<string, string>>; helpMap: Record<string, Record<string, string>> };
  };
}

/** Bir kuralın bir ölçüte bağlanışı: reasonCodes boşsa kuralın tüm nedenleri o ölçüte girer. */
export interface ScBinding {
  readonly sc: string;
  readonly reasonCodes: readonly string[] | null;
  readonly level: RulePolicy;
  readonly toolkitLevel: string;
}

export interface IbmMetadata {
  /** IBM kuralı -> WCAG ölçüt bağları (yalnız IBM_POLICY kümesi). */
  readonly bindings: ReadonlyMap<string, readonly ScBinding[]>;
  /** Kural düzeyi İngilizce mesaj ("group"); yoksa kural kimliği. */
  readonly groupMessage: ReadonlyMap<string, string>;
  readonly helpPath: ReadonlyMap<string, string>;
}

const require = createRequire(import.meta.url);
let cached: IbmMetadata | null = null;

export function buildIbmMetadata(guidelines: readonly Guideline[], nls: Record<string, Record<string, string>>, help: Record<string, Record<string, string>>): IbmMetadata {
  const policy = guidelines.find((g) => g.id === IBM_POLICY);
  if (!policy) throw new Error(`IBM kural kümesi bulunamadı: ${IBM_POLICY}`);
  const bindings = new Map<string, ScBinding[]>();
  for (const cp of policy.checkpoints) {
    for (const r of cp.rules ?? []) {
      const binding: ScBinding = { sc: cp.num, reasonCodes: r.reasonCodes && r.reasonCodes.length > 0 ? [...r.reasonCodes] : null, level: r.level, toolkitLevel: r.toolkitLevel };
      bindings.set(r.id, [...(bindings.get(r.id) ?? []), binding]);
    }
  }
  const groupMessage = new Map(Object.entries(nls).map(([id, m]) => [id, m.group ?? m['0'] ?? id] as const));
  const helpPath = new Map(Object.entries(help).map(([id, m]) => [id, m.group ?? `/en-US/${id}.html`] as const));
  return { bindings, groupMessage, helpPath };
}

/** ace-node.js bir kez yüklenir (~685 KB; yalnız meta veri okunur, Node'da kural koşulmaz). */
export function ibmMetadata(): IbmMetadata {
  if (cached) return cached;
  const ace = require('accessibility-checker-engine/ace-node.js') as AceNode;
  const checker = new ace.Checker();
  cached = buildIbmMetadata(checker.getGuidelines(), checker.engine.nlsMap, checker.engine.helpMap);
  return cached;
}

/** WCAG ölçüt numarası mı (1.1.1, 1.4.10)? IBM kümelerinde "HTML", "ARIA" gibi WCAG dışı kontrol noktaları da var. */
const SC_PATTERN = /^\d\.\d{1,2}\.\d{1,2}$/;

/**
 * Bir IBM sonucunun (kural + neden) WCAG ölçütleri: yalnız IBM_POLICY'de bu kural/neden için VIOLATION düzeyindeki bağlar.
 * Boş dizi: WCAG ihlali değil (RECOMMENDATION ya da WCAG dışı) -> bulgu alınmaz.
 */
export function wcagCriteriaForIbm(meta: IbmMetadata, ruleId: string, reasonId: string): string[] {
  const list = meta.bindings.get(ruleId) ?? [];
  const scs = list
    .filter((b) => b.level === 'VIOLATION' && SC_PATTERN.test(b.sc))
    .filter((b) => b.reasonCodes === null || b.reasonCodes.includes(reasonId))
    .map((b) => b.sc);
  return [...new Set(scs)];
}

/** IBM kural kimliği -> rapor kimliği (ibm-input-label-exists). Küçük harf, alfasayısal dışı tire. */
export function ibmReportRuleId(ibmRuleId: string): string {
  const slug = ibmRuleId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${IBM_RULE_PREFIX}${slug}`.slice(0, 100);
}

/**
 * IBM'in etki düzeyi yok. Geçici eşleme (kalibrasyona kadar; yalnız öncelik sırasını etkiler, skora girmez):
 * IBM "toolkit level" 1 (en temel) -> serious, 2 -> moderate, 3-4 -> minor.
 */
export function ibmImpact(meta: IbmMetadata, ruleId: string): Impact {
  const levels = (meta.bindings.get(ruleId) ?? []).filter((b) => b.level === 'VIOLATION').map((b) => Number(b.toolkitLevel));
  const best = levels.length > 0 ? Math.min(...levels) : 3;
  return best <= 1 ? 'serious' : best === 2 ? 'moderate' : 'minor';
}

export const ibmHelpUrl = (meta: IbmMetadata, ruleId: string): string => `${IBM_HELP_BASE}${meta.helpPath.get(ruleId) ?? `/en-US/${ruleId}.html`}`;
export const ibmGroupMessage = (meta: IbmMetadata, ruleId: string): string => meta.groupMessage.get(ruleId) ?? ruleId;

/** WCAG ihlali üretebilen tüm IBM kuralları (IBM_POLICY'de en az bir VIOLATION bağı olanlar), rapor kimliğiyle. */
export function ibmWcagRuleIds(meta: IbmMetadata): string[] {
  return [...meta.bindings.entries()]
    .filter(([, list]) => list.some((b) => b.level === 'VIOLATION' && SC_PATTERN.test(b.sc)))
    .map(([id]) => id)
    .toSorted();
}
