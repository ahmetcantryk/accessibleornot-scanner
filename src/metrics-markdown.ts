import type { PageMetrics, ReportMetrics } from './metrics.js';
import { TEMPLATE_LABEL_TR } from './types.js';

/** Markdown raporunun "Sayfa metrikleri" bölümü (Lighthouse, mobil, simulate). */

const STATUS_TR: Readonly<Record<ReportMetrics['status'], string>> = {
  complete: 'tam',
  partial: 'KISMİ (metrics partial)',
  skipped: 'ölçülemedi',
  disabled: 'kapalı',
};

const num = (v: number | null, unit = ''): string => (v === null ? '-' : `${v}${unit}`);
const kb = (bytes: number | null): string => (bytes === null ? '-' : `${Math.round(bytes / 1024)} KB`);

function pageRow(p: PageMetrics): string {
  const label = p.isHome ? 'Ana sayfa' : TEMPLATE_LABEL_TR[p.templateKind];
  return `| ${label} | <${p.url}> | ${num(p.performance)} | ${num(p.accessibility)} | ${num(p.bestPractices)} | ${num(p.seo)} | ${num(p.lcpMs, ' ms')} | ${num(p.clsScore)} | ${num(p.tbtMs, ' ms')} | ${num(p.fcpMs, ' ms')} | ${num(p.ttfbMs, ' ms')} | ${kb(p.transferBytes)} | ${num(p.requests)} |`;
}

export function renderMetricsSection(m: ReportMetrics): string[] {
  const head = `## Sayfa metrikleri (Lighthouse, ${m.formFactor}, ${m.throttling}): ${STATUS_TR[m.status]}, ${m.measured}/${m.planned} sayfa`;
  if (m.pages.length === 0) return [head, '', ...(m.notes.length > 0 ? m.notes.map((n) => `- ${n}`) : ['Ölçüm yok.']), ''];
  return [
    head,
    '',
    `Medyan: performans ${num(m.summary.performance)}, SEO ${num(m.summary.seo)}, en iyi uygulamalar ${num(m.summary.bestPractices)}. Lighthouse erişilebilirlik puanı bilgi amaçlıdır; skorumuz axe taramasından gelir.`,
    '',
    '| Sayfa | URL | Perf. | Erişil. | En iyi uyg. | SEO | LCP | CLS | TBT | FCP | TTFB | Aktarım | İstek |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...m.pages.map(pageRow),
    '',
    ...m.notes.map((n) => `- Not: ${n}`),
    ...(m.notes.length > 0 ? [''] : []),
  ];
}
