import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createContext, launchBrowser } from './browser.js';
import { createBudget } from './budget.js';
import { MIN_REQUEST_INTERVAL_MS } from './config.js';
import { buildCoverage } from './coverage.js';
import { discover } from './discover.js';
import { formatZodError, TargetUrlSchema } from './input.js';
import { errorMessage, log } from './log.js';
import { hostGuard, SsrfBlockedError } from './net-guard.js';
import { kindOf } from './page-kind.js';
import { planPages, selectQuick } from './plan.js';
import { createThrottle, loadRobots } from './politeness.js';
import { safeGet } from './safe-request.js';
import { envLimits, QUICK_TEMPLATE_PAGES, ScanModeSchema, scanProfile } from './scan-limits.js';

/**
 * Yalnız keşif + plan (tarama yok): sitemap, şablon sınıflandırması ve sayfa seçimi çıktısı.
 * Kullanım: pnpm exec tsx src/discover-cli.ts https://ornek.com [--mode full|quick]
 * Kota: SCAN_MAX_PAGES (sayfa×görünüm). Çıktı stdout'a tek JSON; günlük stderr'e.
 */

const EXIT = { ok: 0, badInput: 1, notScannable: 2, crash: 3 } as const;

async function resolveOrigin(url: string, request: Parameters<typeof safeGet>[0], wait: () => Promise<void>): Promise<string> {
  await wait();
  try {
    return new URL((await safeGet(request, url, { timeout: 20_000 })).url()).origin;
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    log.warn(`Köken çözümlenemedi, girdi kullanılacak: ${errorMessage(err)}`);
    return new URL(url).origin;
  }
}

async function run(url: string, mode: z.infer<typeof ScanModeSchema>): Promise<number> {
  const reason = await hostGuard.checkUrl(url);
  if (reason) throw new SsrfBlockedError(reason);
  const profile = scanProfile(mode, envLimits());
  const budget = createBudget(profile.maxMs);
  const throttle = createThrottle(MIN_REQUEST_INTERVAL_MS);
  const startedAt = Date.now();
  const browser = await launchBrowser();
  try {
    const context = await createContext(browser, 'desktop');
    const origin = await resolveOrigin(url, context.request, throttle.wait);
    const robots = await loadRobots(origin, context.request, throttle);
    throttle.raiseInterval(robots.intervalMs);
    const discovery = await discover(origin, { context, throttle, robots, options: { ...profile, budget } });
    await context.close();
    const candidates = profile.mode === 'quick' ? selectQuick(discovery.selected, QUICK_TEMPLATE_PAGES) : discovery.selected;
    const plan = planPages(candidates, profile.viewports.length, profile.maxPages);
    const planned = { ...discovery, selected: plan.candidates };
    const out = {
      target: origin,
      mode: profile.mode,
      maxPages: profile.maxPages,
      viewports: profile.viewports,
      durationMs: Date.now() - startedAt,
      requestsMade: throttle.count(),
      platform: discovery.platform,
      homeStatus: discovery.homeStatus,
      linksFound: discovery.linksFound,
      candidatesByTemplate: discovery.candidatesByTemplate,
      discoveryCoverage: discovery.coverage,
      plan: {
        candidatesBeforeCap: plan.candidatesBeforeCap,
        pageLimitHit: plan.pageLimitHit,
        coverage: plan.coverage,
        selected: plan.candidates.map((c) => ({ url: c.url, kind: kindOf(c), template: c.template, source: c.source })),
      },
      /** Tarama yapılmadığı için scanned = 0; seçilenler "timeLimit" nedeninde görünür. */
      coverageIfNotScanned: buildCoverage(planned, []),
      notes: discovery.notes,
    };
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    return discovery.homeStatus === 'ok' ? EXIT.ok : EXIT.notScannable;
  } finally {
    await browser.close().catch((err: unknown) => log.warn(`Tarayıcı kapatılamadı: ${errorMessage(err)}`));
  }
}

async function main(): Promise<void> {
  let url: string;
  let mode: z.infer<typeof ScanModeSchema>;
  try {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(2).filter((a) => a !== '--'),
      allowPositionals: true,
      options: { mode: { type: 'string', default: 'full' } },
    });
    url = TargetUrlSchema.parse(positionals[0]);
    mode = ScanModeSchema.parse(values.mode);
  } catch (err) {
    log.error(`Geçersiz girdi: ${err instanceof z.ZodError ? formatZodError(err) : errorMessage(err)}\nKullanım: tsx src/discover-cli.ts https://ornek.com [--mode quick|full]`);
    process.exitCode = EXIT.badInput;
    return;
  }
  try {
    process.exitCode = await run(url, mode);
  } catch (err) {
    log.error(err instanceof SsrfBlockedError ? err.message : `Keşif durdu: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    process.exitCode = err instanceof SsrfBlockedError ? EXIT.badInput : EXIT.crash;
  }
}

await main();
