import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NOT_CHECKED_STATEMENT, type AccessibilityStatementCheck, type LegalSignals } from './accessibility-statement.js';
import { classifyUrl } from './classify.js';
import { buildCoverage, type Coverage } from './coverage.js';
import { AXE_TAGS, MAX_NODE_SAMPLES, MIN_RELIABLE_COVERAGE, TOP_FINDINGS_IN_REPORT, USER_AGENT } from './config.js';
import { AXE_VERSION, DEFAULT_ENGINES, IBM_ENGINE_VERSION, type EngineName } from './engines.js';
import { IBM_POLICY } from './ibm-rules.js';
import { isScored } from './priority.js';
import { RULE_TEXT_TR_IBM } from './rule-text-tr.js';
import { renderMetricsSection } from './metrics-markdown.js';
import { disabledMetrics, type ReportMetrics } from './metrics.js';
import { aggregateNeedsReview } from './needs-review.js';
import { aggregateFindings, siteScore, summarizeTemplates } from './priority.js';
import { DEFAULT_SCAN_MAX_MS, DEFAULT_SCAN_MAX_PAGES, DEFAULT_SCAN_MODE, type ScanMode } from './scan-limits.js';
import type { ShotRefs } from './shot-collector.js';
import { EMPTY_REPORT_SHOTS, type ReportShots } from './shot-math.js';
import { disabledReview, type MeaningReview } from './meaning/types.js';
import { buildSummary, type ReportSummary } from './summary.js';
import {
  CORE_TEMPLATES,
  TEMPLATE_LABEL_TR,
  type DiscoveryResult,
  type Finding,
  type NeedsReviewItem,
  type PageFinding,
  type PageScan,
  type ReportPage,
  type Template,
  type TemplateSummary,
  type ViewportName,
} from './types.js';

/** Taramanın hangi modda ve hangi sert sınırlarla yapıldığı; sınıra takıldıysa ne kadarı kesildi. */
export interface ScanLimitsInfo {
  /** axe tarafının süre sınırı. */
  readonly maxMs: number;
  /** Lighthouse metrik aşamasının ayrı süre bütçesi (quick: 0). */
  readonly metricsMaxMs: number;
  /** En çok sayfa×görünüm. */
  readonly maxPages: number;
  readonly viewports: readonly ViewportName[];
  /** Süre sınırı taramayı kesti mi (kısmi sonuç; skor güvenilmez). */
  readonly timeLimitHit: boolean;
  /** Sayfa sınırı aday URL listesini kırptı mı (şablonlar arasında round-robin; skor güvenilirliğini etkilemez). */
  readonly pageLimitHit: boolean;
  /** Sayfa sınırından önceki aday URL sayısı. */
  readonly candidatesBeforeCap: number;
  /** Süre sınırı nedeniyle hiç taranmayan sayfa×görünüm sayısı. */
  readonly notScannedDueToTime: number;
}

export interface ScanRunInfo {
  readonly mode: ScanMode;
  readonly limits: ScanLimitsInfo;
  /** Taramada açık motorlar (SCAN_ENGINES); yoksa varsayılan. */
  readonly engines?: readonly EngineName[];
}

function defaultRunInfo(scans: readonly PageScan[]): ScanRunInfo {
  return {
    mode: DEFAULT_SCAN_MODE,
    engines: DEFAULT_ENGINES,
    limits: {
      maxMs: DEFAULT_SCAN_MAX_MS,
      metricsMaxMs: 0,
      maxPages: DEFAULT_SCAN_MAX_PAGES,
      viewports: [...new Set(scans.map((s) => s.viewport))],
      timeLimitHit: false,
      pageLimitHit: false,
      candidatesBeforeCap: new Set(scans.map((s) => s.url)).size,
      notScannedDueToTime: 0,
    },
  };
}

/** Süre sınırı kesintisi her şeyin önüne geçer; sonra hiç tarama yok, sonra düşük kapsama. */
function caveatFor(run: ScanRunInfo, scanned: number, attempted: number, planned: number): string | null {
  if (run.limits.timeLimitHit) {
    return `Süre sınırı nedeniyle ${scanned} sayfa tarandı (planlanan ${planned} sayfa×görünüm, sınır ${Math.round(run.limits.maxMs / 1000)} sn); skor temsilî olmayabilir.`;
  }
  if (attempted === 0) return 'Hiç sayfa taranamadı.';
  const coverage = scanned / attempted;
  return coverage < MIN_RELIABLE_COVERAGE ? `Taranan sayfa×görünüm oranı %${Math.round(coverage * 100)}; skor temsilî değil.` : null;
}

/** Motor sürüm dizesi (API engineVersion): skor motoru axe'in sürümü dahil. IBM skora girene kadar (skor modeli v2) eklenmez. */
export const TOOL_NAME = `accessibleornot-scanner@0.1.0+axe@${AXE_VERSION}`;

/** Motor bazında süre ve IBM birleştirme istatistiği (yalnız taranan sayfalar). */
export interface EngineReport {
  readonly enabled: readonly EngineName[];
  readonly axe: { readonly durationMs: number; readonly avgMsPerPage: number | null };
  readonly ibm: {
    /** IBM'in başarıyla koştuğu sayfa×görünüm. */
    readonly pagesRun: number;
    /** Hata ya da süre aşımı (o sayfalarda yalnız axe sonucu var). */
    readonly pagesFailed: number;
    readonly durationMs: number;
    readonly avgMsPerPage: number | null;
    /** IBM VIOLATION + FAIL sonucu toplamı. */
    readonly issues: number;
    readonly nonWcag: number;
    /** axe ile aynı öğe + ölçütte örtüşen IBM sonucu. */
    readonly confirmed: number;
    readonly ibmOnlyNodes: number;
    /** Bu taramada görülen ama Türkçe metni olmayan IBM kuralları (özgün kimlik; RULE_TEXT_TR_IBM). */
    readonly missingTextTr: readonly string[];
  };
}

export interface Report {
  /** Claude ile anlam kontrolü; skor ve bulgu listesi dışında. */
  readonly meaning: MeaningReview;
  readonly tool: {
    readonly name: string;
    readonly userAgent: string;
    readonly axeTags: readonly string[];
    /** Motor paket sürümleri; ibm null = kapalı. */
    readonly engines: { readonly axe: string; readonly ibm: string | null };
    readonly ibmPolicy: string | null;
  };
  readonly engines: EngineReport;
  /** quick: ana sayfa + en çok 2 şablon sayfası, yalnız masaüstü; full: tüm şablonlar, masaüstü + mobil. */
  readonly mode: ScanMode;
  readonly limits: ScanLimitsInfo;
  readonly target: string;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly score: number | null;
  /** Skor güvenilir değilse nedeni; güvenilirse null. */
  readonly scoreCaveat: string | null;
  /** İlk bulgular e-postası için kısa özet (skor, en kritik 3 bulgu, şablonlar, dürüstlük notu). */
  readonly summary: ReportSummary;
  readonly quality: {
    readonly coreTemplatesFound: number;
    readonly coreTemplatesTotal: number;
    /** Plan: denenen + süre sınırı nedeniyle denenmeyen sayfa×görünüm. */
    readonly pageViewportsPlanned: number;
    readonly scanned: number;
    /** Süre sınırı nedeniyle hiç denenmeyen sayfa×görünüm (hata oranına girmez). */
    readonly notScannedDueToTime: number;
    readonly blocked: number;
    readonly errors: number;
    readonly skipped: number;
    /** robots.txt'in bu bota yasakladığı çekirdek şablonlar (ör. Koton: sepet/ödeme/hesap). */
    readonly robotsBlockedTemplates: readonly string[];
    readonly errorRate: number;
    readonly requestsMade: number;
  };
  readonly discovery: DiscoveryResult;
  /** Kapsam: keşfedilen / seçilen / taranan URL, tür kırılımı ve taranmama nedenleri (coverage.ts buildCoverage). */
  readonly coverage: Coverage;
  readonly warnings: readonly string[];
  readonly templates: readonly TemplateSummary[];
  /** WCAG + best-practice bulguları; her birinde `category`. Skor yalnız WCAG'dan hesaplanır. */
  readonly findings: readonly Finding[];
  /** axe "incomplete": otomatik karar verilemeyen, insan incelemesi gereken kurallar (ihlal değildir). */
  readonly needsReview: readonly NeedsReviewItem[];
  /**
   * WCAG dışı yasal/EAA işaretleri (ör. BFSG erişilebilirlik beyanı linki). Belgelendirme gereğidir:
   * bulgu listesine, skora ve özete girmez.
   */
  readonly legal: LegalSignals;
  /** Lighthouse metrikleri (mobil, simulate): sayfa bazında puan + Web Vitals, sayfa medyanı özet. */
  readonly metrics: ReportMetrics;
  /** Sayfa×görünüm kayıtları; her birinde `findings` (kural, etki, sayı, en çok 3 örnek) garanti. */
  readonly pages: readonly ReportPage[];
  /**
   * Görsel kanıt: ana sayfa tam sayfa görüntülerinin adları (yoksa null). Bulgu kırpmaları findings[].shotKey'de.
   * Runner yalnız API'ye yüklenebilen adları bırakır (withUploadedShots).
   */
  readonly shots: ReportShots;
}

/** Bulgulara kırpma adını işler (yalnız toplayıcının aldığı kurallar; diğerleri null). */
const withShotKeys = (findings: readonly Finding[], refs: ShotRefs | undefined): Finding[] =>
  findings.map((f) => ({ ...f, shotKey: refs?.findings[f.ruleId] ?? null }));

/**
 * Yüklenemeyen görüntülerin adlarını rapordan düşürür (yeni rapor döner). Runner, API'ye PUT edebildiği
 * adları verir; rapor yalnız gerçekten okunabilecek görüntülere işaret eder.
 */
export function withUploadedShots(report: Report, uploaded: ReadonlySet<string>): Report {
  const keep = (name: string | null | undefined): string | null => (name && uploaded.has(name) ? name : null);
  return {
    ...report,
    shots: { home: { desktop: keep(report.shots.home.desktop), mobile: keep(report.shots.home.mobile) } },
    findings: report.findings.map((f) => ({ ...f, shotKey: keep(f.shotKey) })),
    meaning: { ...report.meaning, items: report.meaning.items.map((i) => ({ ...i, shotKey: keep(i.shotKey) })) },
  };
}

/** axe ihlallerinden sayfa bazlı sade bulgu listesi (örnekler en çok MAX_NODE_SAMPLES). */
export function pageFindings(scan: PageScan): PageFinding[] {
  return scan.violations.map((v) => ({
    ruleId: v.ruleId,
    impact: v.impact,
    category: v.category,
    engines: v.engines,
    confirmedBy: v.confirmedBy,
    scoreEligible: v.scoreEligible,
    count: v.nodeCount,
    samples: v.samples.slice(0, MAX_NODE_SAMPLES).map((n) => ({ selector: n.target, html: n.html })),
  }));
}

export const toReportPage = (scan: PageScan): ReportPage => ({ ...scan, findings: pageFindings(scan) });

const avg = (total: number, n: number): number | null => (n === 0 ? null : Math.round(total / n));

export function engineReport(scans: readonly PageScan[], enabled: readonly EngineName[], findings: readonly Finding[]): EngineReport {
  const scanned = scans.filter((s) => s.status === 'scanned');
  const ran = scanned.filter((s) => s.engineRuns.ibm.status === 'ok');
  const failed = scanned.filter((s) => s.engineRuns.ibm.status === 'error' || s.engineRuns.ibm.status === 'timeout');
  const sum = (pick: (s: PageScan) => number, list: readonly PageScan[] = ran): number => list.reduce((n, s) => n + pick(s), 0);
  const axeMs = sum((s) => s.engineRuns.axeMs, scanned);
  const ibmMs = sum((s) => s.engineRuns.ibm.durationMs, [...ran, ...failed]);
  const ibmOnlyRules = findings.filter((f) => f.engines.length === 1 && f.engines[0] === 'ibm').map((f) => f.engineRuleId);
  return {
    enabled,
    axe: { durationMs: axeMs, avgMsPerPage: avg(axeMs, scanned.length) },
    ibm: {
      pagesRun: ran.length,
      pagesFailed: failed.length,
      durationMs: ibmMs,
      avgMsPerPage: avg(ibmMs, ran.length + failed.length),
      issues: sum((s) => s.engineRuns.ibm.issues),
      nonWcag: sum((s) => s.engineRuns.ibm.nonWcag),
      confirmed: sum((s) => s.engineRuns.ibm.confirmed),
      ibmOnlyNodes: sum((s) => s.engineRuns.ibm.ibmOnlyNodes),
      missingTextTr: [...new Set(ibmOnlyRules)].filter((id) => !(id in RULE_TEXT_TR_IBM)).toSorted(),
    },
  };
}

export function buildReport(input: {
  target: string;
  startedAt: Date;
  discovery: DiscoveryResult;
  scans: readonly PageScan[];
  requestsMade: number;
  run?: ScanRunInfo;
  metrics?: ReportMetrics;
  /** Toplayıcının aldığı görüntü adları; yoksa hepsi null. */
  shots?: ShotRefs;
  /** WCAG dışı EAA/BFSG işaretleri; yoksa "denetlenmedi". */
  legal?: LegalSignals;
  meaning?: MeaningReview;
}): Report {
  const run = input.run ?? defaultRunInfo(input.scans);
  const templates = summarizeTemplates(input.scans);
  const scanned = input.scans.filter((s) => s.status === 'scanned').length;
  const blocked = input.scans.filter((s) => s.status === 'blocked').length;
  const errors = input.scans.filter((s) => s.status === 'error').length;
  const skipped = input.scans.filter((s) => s.status === 'skipped').length;
  const attempted = input.scans.length;
  const planned = attempted + run.limits.notScannedDueToTime;
  const robotsBlockedTemplates = [
    ...new Set(input.discovery.skippedByRobots.map((u) => classifyUrl(new URL(u), input.discovery.platform))),
  ].filter((t): t is Template => t !== 'skip' && CORE_TEMPLATES.includes(t) && !templates.some((s) => s.template === t));
  const scoreCaveat = caveatFor(run, scanned, attempted, planned);
  const startedAt = input.startedAt.toISOString();
  const score = siteScore(templates);
  const findings = withShotKeys(aggregateFindings(input.scans), input.shots);
  const needsReview = aggregateNeedsReview(input.scans);
  const engines = run.engines ?? DEFAULT_ENGINES;
  const ibmOn = engines.includes('ibm');
  return {
    meaning: input.meaning ?? disabledReview('Kapalı'),
    tool: {
      name: TOOL_NAME,
      userAgent: USER_AGENT,
      axeTags: AXE_TAGS,
      engines: { axe: AXE_VERSION, ibm: ibmOn ? IBM_ENGINE_VERSION : null },
      ibmPolicy: ibmOn ? IBM_POLICY : null,
    },
    engines: engineReport(input.scans, engines, findings),
    mode: run.mode,
    limits: run.limits,
    target: input.target,
    startedAt,
    durationMs: Date.now() - input.startedAt.getTime(),
    score,
    scoreCaveat,
    summary: buildSummary({ target: input.target, startedAt, score, scoreCaveat, templates, findings, needsReviewCount: needsReview.length }),
    quality: {
      coreTemplatesFound: CORE_TEMPLATES.filter((t) => templates.some((s) => s.template === t)).length,
      coreTemplatesTotal: CORE_TEMPLATES.length,
      pageViewportsPlanned: planned,
      scanned,
      notScannedDueToTime: run.limits.notScannedDueToTime,
      blocked,
      errors,
      skipped,
      robotsBlockedTemplates,
      errorRate: attempted === 0 ? 0 : Math.round(((blocked + errors + skipped) / attempted) * 1000) / 1000,
      requestsMade: input.requestsMade,
    },
    discovery: input.discovery,
    coverage: buildCoverage(input.discovery, input.scans),
    warnings: input.scans.length > 0 ? funnelWarnings(input.scans) : [],
    templates,
    findings,
    needsReview,
    legal: input.legal ?? { accessibilityStatement: NOT_CHECKED_STATEMENT },
    metrics: input.metrics ?? disabledMetrics(METRICS_ENGINE_UNKNOWN),
    pages: input.scans.map(toReportPage),
    shots: input.shots ? { home: input.shots.home } : EMPTY_REPORT_SHOTS,
  };
}

/** Metrik ölçümü hiç çalışmadığında (testler, eski çağrılar) motor adı. */
const METRICS_ENGINE_UNKNOWN = 'lighthouse';

const esc = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

const confirmedMark = (f: Finding): string => (f.confirmedBy >= 2 ? `2 motor (${f.confirmedNodes} öğe)` : '-');

function findingRow(f: Finding, i: number): string {
  const wcag = f.wcag.length > 0 ? f.wcag.join(', ') : 'en iyi uygulama';
  const templates = f.templates.map((t) => TEMPLATE_LABEL_TR[t]).join(', ');
  return `| ${i + 1} | \`${f.ruleId}\` ${esc(f.help)} | ${f.impact} | ${wcag} | ${f.priority} | ${templates}${f.inFunnel ? ' (akış)' : ''} | ${f.pages.length} sayfa / ${f.nodeCount} öğe | ${confirmedMark(f)} |`;
}

function ibmOnlySection(r: Report): string[] {
  const ibmOnly = r.findings.filter((f) => f.engines.length === 1 && f.engines[0] === 'ibm');
  const e = r.engines.ibm;
  if (!r.engines.enabled.includes('ibm')) return [];
  const lines = ibmOnly.map((f) => {
    const sample = f.samples[0];
    const where = sample ? ` Örnek: \`${esc(sample.target)}\`` : '';
    return `- \`${f.engineRuleId}\` (${f.impact}, WCAG ${f.wcag.join(', ')}): ${esc(f.titleTr)} — ${f.pages.length} sayfa / ${f.nodeCount} öğe.${where}`;
  });
  return [
    `## Ek bulgular (ikinci motor: IBM Equal Access ${r.tool.engines.ibm ?? '-'}): ${ibmOnly.length} kural (skora girmez)`,
    '',
    `IBM ${e.pagesRun} sayfa×görünümde koştu${e.pagesFailed > 0 ? `, ${e.pagesFailed} sayfada hata/süre aşımı` : ''}; ortalama ${e.avgMsPerPage ?? '-'} ms/sayfa. ${e.confirmed} IBM sonucu axe bulgusunu aynı öğe ve ölçütte doğruladı; ${e.ibmOnlyNodes} öğe yalnız IBM'de. Bu bulgular kalibrasyon tamamlanana kadar skora girmez (ADR-0005 §4.1-4).`,
    '',
    ...(lines.length === 0 ? ['Yok.'] : lines),
    '',
  ];
}

function findingDetail(f: Finding, i: number): string {
  const sample = f.samples[0];
  return [
    `### ${i + 1}. ${f.ruleId} — ${f.help}`,
    `- Etki: **${f.impact}**, WCAG: ${f.wcag.join(', ') || '-'}, öncelik: **${f.priority}**, görünüm: ${f.viewports.join(' + ')}`,
    `- Etkilenen sayfalar: ${f.pages.map((p) => `<${p}>`).join(', ')}`,
    sample ? `- Örnek öğe: \`${esc(sample.target)}\` — \`${esc(sample.html).slice(0, 140)}\`` : '- Örnek öğe: -',
    `- Kural açıklaması: ${f.helpUrl}`,
  ].join('\n');
}

/** Boş sepetle ödeme sayfası çoğu sitede sepet ya da giriş ekranını gösterir; bunu açıkça işaretle. */
export function funnelWarnings(pages: readonly PageScan[]): string[] {
  const titleOf = (t: 'cart' | 'checkout'): string | undefined =>
    pages.find((p) => p.template === t && p.status === 'scanned' && p.viewport === 'desktop')?.title;
  const cart = titleOf('cart');
  const checkout = titleOf('checkout');
  const warnings: string[] = [
    'Sepet/ödeme boş sepetle tarandı; dolu sepet ve ödeme adımları (adres, kart formu) PoC kapsamında değil.',
  ];
  if (cart && checkout && cart === checkout) {
    warnings.push(`Ödeme sayfası sepetle aynı başlığı taşıyor ("${cart}"); muhtemelen boş sepet/giriş kapısına düşüyor, ödeme formu denetlenmedi.`);
  }
  return warnings;
}

function bestPracticeSection(findings: readonly Finding[]): string[] {
  const lines = findings.map((f) => `- \`${f.ruleId}\` (${f.impact}): ${esc(f.help)} — ${f.pages.length} sayfa / ${f.nodeCount} öğe`);
  return [`## En iyi uygulama bulguları: ${findings.length} kural (skora girmez)`, '', ...(lines.length === 0 ? ['Yok.'] : lines), ''];
}

function needsReviewLine(n: NeedsReviewItem): string {
  const sample = n.samples[0];
  const where = sample ? ` Örnek: <${sample.url}> \`${esc(sample.selector)}\`` : '';
  const templates = n.templates.map((t) => TEMPLATE_LABEL_TR[t]).join(', ');
  return `- \`${n.ruleId}\` (${n.impact}, ${n.category}): ${n.titleTr} — ${n.count} öğe, ${templates}.${where}`;
}

function needsReviewSection(items: readonly NeedsReviewItem[]): string[] {
  const lines = items.map(needsReviewLine);
  return [`## İncelenmeli: ${items.length} kural (otomatik karar verilemedi, ihlal sayılmaz)`, '', ...(lines.length === 0 ? ['Yok.'] : lines), ''];
}

const STATEMENT_MARK: Readonly<Record<AccessibilityStatementCheck['status'], string>> = {
  pass: 'VAR',
  missing: 'YOK',
  unreachable: 'AÇILMIYOR',
  'not-checked': 'DENETLENMEDİ',
};

const REACHABILITY_TR = { reachable: 'açılıyor', unreachable: 'açılmıyor', 'not-verified': 'doğrulanmadı (başka köken ya da robots.txt)' } as const;

function legalSection(legal: LegalSignals): string[] {
  const s = legal.accessibilityStatement;
  const link = s.url ? `- Link: <${s.url}> "${esc(s.linkText ?? '')}"${s.inFooter ? ' (alt bilgi)' : ''} · ${s.reachability ? REACHABILITY_TR[s.reachability] : '-'}${s.httpStatus !== null ? ` (HTTP ${s.httpStatus})` : ''}` : null;
  return [
    '## Yasal / EAA belgelendirme (WCAG dışı, skora girmez)',
    '',
    `- Erişilebilirlik beyanı (${s.basis}): **${STATEMENT_MARK[s.status]}** — ${s.titleTr}`,
    ...(link ? [link] : []),
    `- ${s.descriptionTr}`,
    '',
  ];
}

function shotsLine(r: Report): string {
  const home = [r.shots.home.desktop && 'masaüstü', r.shots.home.mobile && 'mobil'].filter(Boolean).join(' + ') || 'yok';
  const crops = r.findings.filter((f) => f.shotKey).length;
  return `ana sayfa görüntüsü ${home}, ${crops} bulgu kırpması`;
}

export function renderMarkdown(r: Report): string {
  const top = r.findings.filter(isScored).slice(0, TOP_FINDINGS_IN_REPORT);
  const bestPractice = r.findings.filter((f) => f.category === 'best-practice');
  const q = r.quality;
  const failed = r.pages.filter((p) => p.status !== 'scanned');
  const banners = [...new Set(r.pages.map((p) => p.consentBanner))].join(', ');
  return [
    `# Erişilebilirlik raporu: ${r.target}`,
    '',
    `Tarih: ${r.startedAt} · Süre: ${Math.round(r.durationMs / 1000)} sn · Platform tahmini: ${r.discovery.platform} · Motor: axe-core ${r.tool.engines.axe} (${r.tool.axeTags.join(', ')})${r.tool.engines.ibm ? ` + IBM Equal Access ${r.tool.engines.ibm} (${r.tool.ibmPolicy}, skor dışı)` : ''}`,
    '',
    `## Özet skor: ${r.score ?? '-'} / 100${r.scoreCaveat ? ` (GÜVENİLMEZ: ${r.scoreCaveat})` : ''}`,
    '',
    'Skor, şablon başına ağırlıklı kural geçme oranının ortalamasıdır (sepet/ödeme ×1.5). Otomatik test WCAG sorunlarının yalnızca bir kısmını yakalar; bu skor uyum beyanı değildir.',
    '',
    '## Veri kalitesi',
    '',
    `- Mod: ${r.mode === 'quick' ? 'hızlı (ana sayfa + en çok 2 şablon sayfası, yalnız masaüstü)' : 'tam'} · sınırlar: ${Math.round(r.limits.maxMs / 1000)} sn, en çok ${r.limits.maxPages} sayfa×görünüm${r.limits.timeLimitHit ? ` · SÜRE SINIRINA TAKILDI (${r.limits.notScannedDueToTime} sayfa×görünüm taranmadı)` : ''}${r.limits.pageLimitHit ? ` · sayfa sınırı: ${r.limits.candidatesBeforeCap} adaydan seçildi` : ''}`,
    `- Çekirdek şablon kapsaması: ${q.coreTemplatesFound}/${q.coreTemplatesTotal} (ürün, kategori, sepet, ödeme, hesap)`,
    `- Sayfa×görünüm: ${q.pageViewportsPlanned} planlandı, ${q.scanned} tarandı, ${q.blocked} engellendi, ${q.skipped} atlandı (devre kesici), ${q.errors} hata (hata oranı ${(q.errorRate * 100).toFixed(1)}%)`,
    `- Siteye yapılan belge isteği: ${q.requestsMade} (en fazla 1/sn) · robots.txt: ${r.discovery.robots.status}${r.discovery.robots.crawlDelaySec ? `, crawl-delay ${r.discovery.robots.crawlDelaySec} sn` : ''}`,
    `- robots.txt ile yasaklı çekirdek şablonlar: ${q.robotsBlockedTemplates.map((t) => TEMPLATE_LABEL_TR[t as Template]).join(', ') || 'yok'}`,
    `- Çerez bannerı durumu: ${banners || '-'}`,
    `- Keşif notları: ${r.discovery.notes.join(' · ') || '-'}`,
    `- Görsel kanıt: ${shotsLine(r)}`,
    ...r.warnings.map((w) => `- Uyarı: ${w}`),
    '',
    '## Şablon kırılımı',
    '',
    '| Şablon | Sayfa | Skor | İhlal edilen WCAG kuralı | İhlalli öğe (masaüstü+mobil) | En iyi uygulama ihlali |',
    '|---|---|---|---|---|---|',
    ...r.templates.map((t) => `| ${TEMPLATE_LABEL_TR[t.template]} | ${t.pagesScanned} | ${t.score ?? '-'} | ${t.violationRules} | ${t.violationNodes} | ${t.bestPracticeRules} |`),
    '',
    `## İlk ${top.length} WCAG bulgusu (öncelik = etki × etkilenen sayfa × akış çarpanı)`,
    '',
    '| # | Kural | Etki | WCAG | Öncelik | Şablonlar | Yaygınlık | Doğrulama |',
    '|---|---|---|---|---|---|---|---|',
    ...top.map(findingRow),
    '',
    ...top.flatMap((f, i) => [findingDetail(f, i), '']),
    ...bestPracticeSection(bestPractice),
    ...ibmOnlySection(r),
    ...needsReviewSection(r.needsReview),
    ...legalSection(r.legal),
    ...renderMetricsSection(r.metrics),
    '## Taranamayan sayfalar',
    '',
    ...(failed.length === 0 ? ['Yok.'] : failed.map((p) => `- [${p.viewport}] ${p.url}: ${p.status} (${p.error ?? '-'})`)),
    '',
  ].join('\n');
}

export async function writeReport(r: Report, outDir: string): Promise<{ json: string; md: string }> {
  await mkdir(outDir, { recursive: true });
  const host = new URL(r.target).hostname;
  const date = r.startedAt.slice(0, 10);
  const json = path.join(outDir, `${host}-${date}.json`);
  const md = path.join(outDir, `${host}-${date}.md`);
  await writeFile(json, JSON.stringify(r, null, 2), 'utf8');
  await writeFile(md, renderMarkdown(r), 'utf8');
  return { json, md };
}
