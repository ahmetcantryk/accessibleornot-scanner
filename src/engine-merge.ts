import { MAX_NODE_SAMPLES } from './config.js';
import type { EngineName } from './engines.js';
import type { IbmIssue } from './ibm.js';
import { ibmGroupMessage, ibmHelpUrl, ibmImpact, ibmReportRuleId, wcagCriteriaForIbm, type IbmMetadata } from './ibm-rules.js';
import type { RuleViolation } from './types.js';

/**
 * İki motorun sayfa×görünüm bulgularını birleştirir (ADR-0005 §4.1-3).
 * Anahtar: öğe (normalize XPath) + WCAG ölçütü; sayfa ve görünüm çağıranın kapsamıdır (bu fonksiyon tek sayfa×görünüm alır).
 *  - IBM sonucu, aynı öğede aynı ölçüt için axe ihlaliyle örtüşüyorsa: axe kuralı engines ["axe","ibm"], confirmedBy 2.
 *  - Örtüşmüyorsa: IBM'e özgü bulgu (ruleId "ibm-...", engines ["ibm"], category "wcag", scoreEligible false).
 *  - Aynı öğe + ölçüt anahtarlarının tümü daha önce bir IBM'e özgü bulguda görüldüyse yinelenen sayılır, ikinci kez yazılmaz.
 *  - WCAG ölçütüne bağlanmayan IBM sonucu (RECOMMENDATION ya da WCAG dışı) alınmaz.
 *  - Eşdeğer kural çiftleri (EQUIVALENT_RULES, ADR-0005 §4.1-3): iki motor aynı sorunu farklı öğeye yazıyorsa (axe tabloya,
 *    IBM hücreye; axe gizli kapsayıcıya, IBM içindeki odaklanabilir öğeye) üst/alt öğe ilişkisi ve ortak ölçüt yeterli sayılır.
 *    Yalnız tablodaki çiftler için; genel üst/alt eşleşme sayfa düzeyi axe bulgularının (html) her şeyi yutmasına yol açar.
 */

/**
 * axe kuralı -> aynı sorunu başka öğede raporlayan IBM kuralları. Fixture'da ölçülerek eklendi (2026-10-08):
 * td-headers-attr <table>, table_headers_ref_valid <td>; aria-hidden-focus kapsayıcı, aria_hidden_nontabbable odaklanabilir alt öğe.
 */
export const EQUIVALENT_RULES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['td-headers-attr', new Set(['table_headers_ref_valid'])],
  ['aria-hidden-focus', new Set(['aria_hidden_nontabbable'])],
]);

/** a, b'nin kendisi ya da atası mı (normalize XPath öneki, segment sınırında). */
const isAncestorOrSelf = (a: string, b: string): boolean => b === a || b.startsWith(`${a}/`);

export interface AxeViolationWithPaths {
  readonly violation: RuleViolation;
  /** axe düğümlerinin XPath'leri (sayfada çözüldü); çözülemeyen düğüm null. */
  readonly xpaths: readonly (string | null)[];
}

export interface MergeStats {
  /** Sayfadan gelen IBM VIOLATION + FAIL sonucu. */
  readonly ibmIssues: number;
  /** WCAG ölçütüne bağlanmadığı için alınmayan. */
  readonly nonWcag: number;
  /** axe ile aynı öğe + ölçütte örtüşen IBM sonucu. */
  readonly confirmed: number;
  /** IBM'e özgü bulgulara giren öğe sayısı (yinelenenler hariç). */
  readonly ibmOnlyNodes: number;
  /** Aynı öğe + ölçüt anahtarı zaten yazıldığı için atlanan IBM sonucu. */
  readonly duplicates: number;
}

export interface MergeResult {
  readonly violations: readonly RuleViolation[];
  readonly stats: MergeStats;
}

/** /HTML/Body[1]/div -> /html[1]/body[1]/div[1]: küçük harf, eksik sıra [1], boşluk ve sondaki / atılır. */
export function normalizeXPath(xpath: string): string {
  const segments = xpath.trim().toLowerCase().replace(/\s+/g, '').split('/').filter((s) => s !== '');
  return `/${segments.map((s) => (/\[\d+\]$/.test(s) ? s : `${s}[1]`)).join('/')}`;
}

const keyOf = (xpath: string, sc: string): string => `${xpath}|${sc}`;

interface IbmBucket {
  readonly ibmRuleId: string;
  readonly wcag: ReadonlySet<string>;
  readonly issues: readonly IbmIssue[];
}

/** axe ihlal anahtarları: öğe|ölçüt -> o anahtarı taşıyan axe kural kimlikleri. Yalnız WCAG kategorisi (best-practice'te ölçüt yok). */
function axeIndex(axe: readonly AxeViolationWithPaths[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const { violation, xpaths } of axe) {
    for (const raw of xpaths) {
      if (!raw) continue;
      const xpath = normalizeXPath(raw);
      for (const sc of violation.wcag) {
        const key = keyOf(xpath, sc);
        index.set(key, [...(index.get(key) ?? []), violation.ruleId]);
      }
    }
  }
  return index;
}

/** IBM doğrulaması axe ihlalinin metnine dokunmaz: EN başlık/açıklama (help/description) axe'ınkidir. */
function withEngines(v: RuleViolation, confirmedXPaths: ReadonlySet<string> | undefined): RuleViolation {
  const confirmedNodes = confirmedXPaths?.size ?? 0;
  const engines: EngineName[] = confirmedNodes > 0 ? ['axe', 'ibm'] : ['axe'];
  return { ...v, engines, confirmedBy: engines.length, confirmedNodes };
}

export interface RuleTextEn {
  readonly title: string;
  readonly description: string;
}

/**
 * Kuralın sayfa×görünüm kayıtlarından İngilizce metni: axe'ın bulunduğu (axe ya da axe+ibm) kayıt önceliklidir,
 * yoksa IBM kaydı. Boş açıklamalı kayıt, dolu olan varsa geçilir.
 */
export function ruleTextEn(occurrences: readonly Pick<RuleViolation, 'engines' | 'help' | 'description'>[]): RuleTextEn {
  const ranked = [...occurrences.filter((o) => o.engines.includes('axe')), ...occurrences.filter((o) => !o.engines.includes('axe'))];
  const pick = ranked.find((o) => o.description !== '') ?? ranked[0];
  return { title: pick?.help ?? '', description: pick?.description ?? '' };
}

function ibmOnlyViolation(meta: IbmMetadata, bucket: IbmBucket): RuleViolation {
  const uniqueXPaths = new Set(bucket.issues.map((i) => normalizeXPath(i.xpath)));
  const help = ibmGroupMessage(meta, bucket.ibmRuleId);
  const firstMessage = bucket.issues.find((i) => i.message.trim() !== '')?.message.trim() ?? '';
  return {
    ruleId: ibmReportRuleId(bucket.ibmRuleId),
    engineRuleId: bucket.ibmRuleId,
    impact: ibmImpact(meta, bucket.ibmRuleId),
    category: 'wcag',
    help,
    description: firstMessage === help ? '' : firstMessage,
    helpUrl: ibmHelpUrl(meta, bucket.ibmRuleId),
    wcag: [...bucket.wcag].toSorted(),
    nodeCount: uniqueXPaths.size,
    samples: bucket.issues.slice(0, MAX_NODE_SAMPLES).map((i) => ({ target: i.selector || i.xpath, html: i.snippet, failureSummary: i.message })),
    engines: ['ibm'],
    confirmedBy: 1,
    confirmedNodes: 0,
    scoreEligible: false,
  };
}

/** Eşdeğer çift: IBM kuralı tabloda, ortak ölçüt var ve axe düğümü IBM öğesinin atası ya da torunu. */
function equivalentAxeRules(axe: readonly AxeViolationWithPaths[], ibmRuleId: string, xpath: string, scs: readonly string[]): string[] {
  return axe
    .filter(({ violation }) => EQUIVALENT_RULES.get(violation.ruleId)?.has(ibmRuleId) && violation.wcag.some((sc) => scs.includes(sc)))
    .filter(({ xpaths }) => xpaths.some((p) => p !== null && (isAncestorOrSelf(normalizeXPath(p), xpath) || isAncestorOrSelf(xpath, normalizeXPath(p)))))
    .map(({ violation }) => violation.ruleId);
}

export function mergeEngineFindings(axe: readonly AxeViolationWithPaths[], ibm: readonly IbmIssue[], meta: IbmMetadata): MergeResult {
  const index = axeIndex(axe);
  const confirmedByRule = new Map<string, Set<string>>();
  const buckets = new Map<string, IbmBucket>();
  const seenIbmKeys = new Set<string>();
  const seenIbmNodes = new Set<string>();
  let nonWcag = 0;
  let confirmed = 0;
  let duplicates = 0;
  for (const issue of ibm) {
    const scs = wcagCriteriaForIbm(meta, issue.ruleId, issue.reasonId);
    if (scs.length === 0 || !issue.xpath) {
      nonWcag += 1;
      continue;
    }
    const xpath = normalizeXPath(issue.xpath);
    const keys = scs.map((sc) => keyOf(xpath, sc));
    const exact = keys.flatMap((k) => index.get(k) ?? []);
    const axeRules = [...new Set([...exact, ...equivalentAxeRules(axe, issue.ruleId, xpath, scs)])];
    if (axeRules.length > 0) {
      confirmed += 1;
      for (const ruleId of axeRules) confirmedByRule.set(ruleId, new Set([...(confirmedByRule.get(ruleId) ?? []), xpath]));
      continue;
    }
    if (keys.every((k) => seenIbmKeys.has(k))) {
      duplicates += 1;
      continue;
    }
    keys.forEach((k) => seenIbmKeys.add(k));
    seenIbmNodes.add(`${issue.ruleId}|${xpath}`);
    const prev = buckets.get(issue.ruleId);
    buckets.set(issue.ruleId, {
      ibmRuleId: issue.ruleId,
      wcag: new Set([...(prev?.wcag ?? []), ...scs]),
      issues: [...(prev?.issues ?? []), issue],
    });
  }
  const axeOut = axe.map(({ violation }) => withEngines(violation, confirmedByRule.get(violation.ruleId)));
  const ibmOut = [...buckets.values()].map((b) => ibmOnlyViolation(meta, b));
  return {
    violations: [...axeOut, ...ibmOut],
    stats: { ibmIssues: ibm.length, nonWcag, confirmed, ibmOnlyNodes: seenIbmNodes.size, duplicates },
  };
}
