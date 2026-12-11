import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../src/api-client.js';
import { emptyLedger, recordScan, type Ledger } from '../src/host-ledger.js';
import { DEFAULT_LIMITS, runRunner, type RunnerDeps } from '../src/runner-core.js';
import type { ScanOptions, ScanSite } from '../src/scan-site.js';
import { fakeScan } from './fixtures.js';
import { startMockApi, type MockApi, type MockApiOptions } from './mock-api.js';

const TOKEN = 'test-runner-token-0123456789';
let api: MockApi | null = null;

afterEach(async () => {
  await api?.close();
  api = null;
});

async function setup(options: Omit<MockApiOptions, 'token'>, overrides: Partial<RunnerDeps> = {}) {
  api = await startMockApi({ token: TOKEN, ...options });
  const persisted: Ledger[] = [];
  const scanSite = vi.fn<ScanSite>(overrides.scanSite ?? fakeScan);
  const deps: RunnerDeps = {
    api: createApiClient({ baseUrl: api.baseUrl, token: TOKEN, retryBaseMs: 5 }),
    limits: DEFAULT_LIMITS,
    ledger: emptyLedger(),
    persistLedger: async (l) => {
      persisted.push(l);
    },
    ...overrides,
    scanSite,
  };
  return { api, deps, scanSite, persisted };
}

describe('runner claim/result akışı', () => {
  it('kuyruk boşsa (204) tarama yapmadan çıkar', async () => {
    const { api, deps, scanSite } = await setup({ jobs: [] });
    const result = await runRunner(deps);
    expect(result.stopReason).toBe('queue_empty');
    expect(result.jobs).toHaveLength(0);
    expect(scanSite).not.toHaveBeenCalled();
    expect(api.claims()).toBe(1);
    expect(api.results()).toHaveLength(0);
  });

  it('zarflı boş yanıtı ({data:null}) da kuyruk boş sayar', async () => {
    const { deps } = await setup({ jobs: [], emptyStyle: 'envelope-null' });
    expect((await runRunner(deps)).stopReason).toBe('queue_empty');
  });

  it('işleri tarar, sonucu skor + rapor + summary ile gönderir', async () => {
    const { api, deps, scanSite } = await setup({ jobs: [{ id: 'job-1', host: 'magaza.com' }, { id: 'job-2', host: 'https://ornek.com.tr' }] });
    const result = await runRunner(deps);

    expect(result.stopReason).toBe('queue_empty');
    expect(result.jobs.map((j) => j.outcome)).toEqual(['completed', 'completed']);
    expect(scanSite.mock.calls.map((c) => c[0])).toEqual(['https://magaza.com', 'https://ornek.com.tr']);
    expect(result.deliveryFailed).toBe(false);

    const [first] = api.results();
    expect(first?.jobId).toBe('job-1');
    expect(first?.token).toBe(TOKEN);
    const body = first?.body as { status: string; score: number; summary: Record<string, unknown>; report: { target: string } };
    expect(body.status).toBe('completed');
    expect(typeof body.score).toBe('number');
    expect(body.report.target).toBe('https://magaza.com');
    expect(body.summary).toMatchObject({ score: body.score, date: '2026-10-07', automatedCoveragePct: 57 });
    expect(first?.body).toMatchObject({ scoreReliable: true, engineVersion: expect.stringMatching(/^accessibleornot-scanner@0\.1\.0\+axe@4\.14\.\d+$/), pagesScanned: 3, finalOrigin: 'https://magaza.com' });
  });

  it('summary: en kritik 3 bulgu Türkçe açıklama ve WCAG ile, şablonlar ve dürüstlük notu', async () => {
    const { api, deps } = await setup({ jobs: [{ id: 'j', host: 'magaza.com' }] });
    await runRunner(deps);
    const summary = api.results()[0]?.body['summary'] as {
      topFindings: { ruleId: string; impact: string; title: string; description: string; wcag: string[] }[];
      templatesScanned: { label: string }[];
      honestyNote: string;
    };
    expect(summary.topFindings).toHaveLength(3);
    expect(summary.topFindings.map((f) => f.ruleId)).toEqual(['button-name', 'image-alt', 'color-contrast']);
    expect(summary.topFindings[0]).toMatchObject({ impact: 'critical', title: 'Adı olmayan düğmeler', wcag: ['4.1.2'] });
    expect(summary.topFindings.every((f) => f.description.length > 20)).toBe(true);
    expect(summary.templatesScanned.map((t) => t.label)).toEqual(['Ürün', 'Sepet', 'Diğer']);
    expect(summary.honestyNote).toContain("%57'sini");
  });

  it('en fazla N iş alır (varsayılan 3)', async () => {
    const jobs = ['a', 'b', 'c', 'd', 'e'].map((x) => ({ id: x, host: `${x}-magaza.com` }));
    const { api, deps } = await setup({ jobs });
    const result = await runRunner(deps);
    expect(result.stopReason).toBe('max_jobs');
    expect(result.jobs).toHaveLength(3);
    expect(api.claims()).toBe(3);
  });

  it('tarama hatasında status: failed + hata özeti gönderir ve sonraki işe geçer', async () => {
    const scanSite: ScanSite = async (url) => {
      if (url.includes('bozuk')) throw new Error('net::ERR_NAME_NOT_RESOLVED at https://bozuk.com\nstack...');
      return fakeScan(url);
    };
    const { api, deps } = await setup({ jobs: [{ id: 'x1', host: 'bozuk.com' }, { id: 'x2', host: 'saglam.com' }] }, { scanSite });
    const result = await runRunner(deps);
    expect(result.jobs.map((j) => j.outcome)).toEqual(['failed', 'completed']);
    const failed = api.results()[0]?.body;
    expect(failed).toMatchObject({ status: 'failed', score: null });
    expect(String(failed?.['error'])).toContain('ERR_NAME_NOT_RESOLVED');
    expect(String(failed?.['error'])).not.toContain('stack');
  });

  it('aynı host 24 saatte ikinci kez taranmaz (defter + aynı çalıştırma)', async () => {
    const seeded = recordScan(emptyLedger(), 'eski.com', new Date(Date.now() - 60 * 60_000));
    const { api, deps, scanSite, persisted } = await setup(
      { jobs: [{ id: 'd1', host: 'yeni.com' }, { id: 'd2', host: 'www.yeni.com' }, { id: 'd3', host: 'eski.com' }] },
      { ledger: seeded },
    );
    const result = await runRunner(deps);
    expect(result.jobs.map((j) => j.outcome)).toEqual(['completed', 'daily_limit', 'daily_limit']);
    expect(scanSite).toHaveBeenCalledTimes(1);
    expect(api.results().map((r) => r.body['status'])).toEqual(['completed', 'failed', 'failed']);
    expect(String(api.results()[1]?.body['error'])).toContain('24 saat');
    expect(persisted.at(-1)?.hosts).toHaveProperty('yeni.com');
  });

  it('geçersiz/yerel host taranmadan reddedilir', async () => {
    const { api, deps, scanSite } = await setup({ jobs: [{ id: 'r1', host: 'localhost' }, { id: 'r2', host: '192.168.1.10' }, { id: 'r3', host: 'ftp://x.com' }] });
    const result = await runRunner(deps);
    expect(result.jobs.map((j) => j.outcome)).toEqual(['rejected', 'rejected', 'rejected']);
    expect(scanSite).not.toHaveBeenCalled();
    expect(api.results().every((r) => r.body['status'] === 'failed')).toBe(true);
  });

  it('süre sınırına yakınsa yeni iş almaz', async () => {
    const { api, deps } = await setup({ jobs: [{ id: 't', host: 'magaza.com' }] }, { limits: { ...DEFAULT_LIMITS, timeLimitMs: 60_000 } });
    const result = await runRunner(deps);
    expect(result.stopReason).toBe('time_limit');
    expect(api.claims()).toBe(0);
  });

  it('önceden alınmış iş süre bitse de işlenir; tarama süreyi aşarsa timeout + failed', async () => {
    const never: ScanSite = () => new Promise(() => undefined);
    const { api, deps } = await setup(
      { jobs: [] },
      { scanSite: never, preclaimed: { id: 'pre', host: 'yavas.com' }, limits: { maxJobs: 3, timeLimitMs: 50, minJobBudgetMs: 10_000 } },
    );
    const result = await runRunner(deps);
    expect(result.jobs[0]).toMatchObject({ id: 'pre', outcome: 'timeout' });
    expect(api.results()[0]?.body).toMatchObject({ status: 'failed' });
    expect(result.stopReason).toBe('time_limit');
  });

  it('result ucu 5xx dönerse yeniden dener', async () => {
    const { api, deps } = await setup({ jobs: [{ id: 'retry', host: 'magaza.com' }], resultFailures: { count: 2, status: 503 } });
    const result = await runRunner(deps);
    expect(result.deliveryFailed).toBe(false);
    expect(api.resultAttempts()).toBe(3);
    expect(api.results()).toHaveLength(1);
  });

  it('result ucu sürekli 4xx dönerse yeniden denemez, deliveryFailed işaretler', async () => {
    const { api, deps } = await setup({ jobs: [{ id: 'bad', host: 'magaza.com' }], resultFailures: { count: 99, status: 422 } });
    const result = await runRunner(deps);
    expect(result.deliveryFailed).toBe(true);
    expect(api.resultAttempts()).toBe(1);
  });

  it('claim 401 dönerse kalıcı hata (fatal); 503 geçici', async () => {
    const unauthorized = await setup({ jobs: [], claimStatus: 401 });
    expect(await runRunner(unauthorized.deps)).toMatchObject({ stopReason: 'api_error', fatal: true });
    await unauthorized.api.close();
    const unavailable = await setup({ jobs: [], claimStatus: 503 });
    expect(await runRunner(unavailable.deps)).toMatchObject({ stopReason: 'api_error', fatal: false });
  });
});

describe('runner: mod ve ilerleme kalp atışı', () => {
  /** Gerçek scanSite'ın aşama sırasını taklit eder; sahte saati her adımda ilerletir. */
  function scriptedScan(clock: { advance: (ms: number) => void }, seen: ScanOptions[]): ScanSite {
    return async (url, options = {}) => {
      seen.push(options);
      const emit = options.onProgress ?? (() => undefined);
      const origin = new URL(url).origin;
      emit({ stage: 'discovering', pagesDone: 0, pagesTotal: 0, currentUrl: url });
      clock.advance(1_000);
      emit({ stage: 'templates', pagesDone: 0, pagesTotal: 0, currentUrl: origin });
      clock.advance(1_000);
      emit({ stage: 'scanning', pagesDone: 0, pagesTotal: 3, currentUrl: null });
      for (const [i, page] of ['/p/1', 'https://cdn.baska.com/x', '/sepet'].entries()) {
        clock.advance(2_500);
        emit({ stage: 'scanning', pagesDone: i + 1, pagesTotal: 3, currentUrl: page.startsWith('/') ? `${origin}${page}` : page });
      }
      emit({ stage: 'finishing', pagesDone: 3, pagesTotal: 3, currentUrl: null });
      return fakeScan(url);
    };
  }

  function manualClock() {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => { t += ms; } };
  }

  it('aşama değişiminde ve sayfa başına (>=2 sn) progress gönderir; hepsi result\'tan önce gelir', async () => {
    const clock = manualClock();
    const seen: ScanOptions[] = [];
    const { api, deps } = await setup({ jobs: [{ id: 'pg', host: 'magaza.com' }] }, { scanSite: scriptedScan(clock, seen), now: clock.now });
    const result = await runRunner(deps);
    expect(result.jobs[0]).toMatchObject({ outcome: 'completed', mode: 'full', partial: false });
    expect(api.events()).toEqual([
      'progress:discovering', 'progress:templates', 'progress:scanning', 'progress:scanning', 'progress:scanning', 'progress:scanning',
      'progress:finishing', 'result:completed',
    ]);
    const bodies = api.progress().map((p) => p.body);
    expect(api.progress().every((p) => p.jobId === 'pg')).toBe(true);
    expect(bodies.map((b) => `${String(b['stage'])}:${String(b['pagesDone'])}/${String(b['pagesTotal'])}`)).toEqual([
      'discovering:0/0', 'templates:0/0', 'scanning:0/3', 'scanning:1/3', 'scanning:2/3', 'scanning:3/3', 'finishing:3/3',
    ]);
    const elapsed = bodies.map((b) => Number(b['elapsedMs']));
    expect(elapsed).toEqual([...elapsed].sort((a, b) => a - b));
    expect(bodies[3]?.['currentUrl']).toBe('https://magaza.com/p/1');
    expect(bodies[4]?.['currentUrl']).toBeNull(); // host dışı adres gönderilmez
    expect(Object.keys(bodies[0] ?? {}).sort()).toEqual(['currentUrl', 'elapsedMs', 'pagesDone', 'pagesTotal', 'stage']);
  });

  it('progress ucu hata verirse (404) tarama sürer, sonuç gönderilir; en çok 3 deneme', async () => {
    const clock = manualClock();
    const { api, deps } = await setup({ jobs: [{ id: 'pf', host: 'magaza.com' }], progressStatus: 404 }, { scanSite: scriptedScan(clock, []), now: clock.now });
    const result = await runRunner(deps);
    expect(result.jobs[0]?.outcome).toBe('completed');
    expect(result.deliveryFailed).toBe(false);
    expect(api.results()).toHaveLength(1);
    expect(api.progressAttempts()).toBe(3);
  });

  it('iş mode: "quick" ise hızlı profil (yalnız masaüstü, 60 sn) ile taranır; sonuç gövdesinde mode', async () => {
    const seen: ScanOptions[] = [];
    const quickReport: ScanSite = async (url, options) => {
      seen.push(options ?? {});
      const { report } = await fakeScan(url);
      return { report: { ...report, mode: options?.profile?.mode ?? 'full' }, scannable: true };
    };
    const { api, deps } = await setup({ jobs: [{ id: 'q', host: 'magaza.com', mode: 'quick' }, { id: 'f', host: 'ornek.com' }, { id: 'x', host: 'diger.com', mode: 'turbo' }] }, { scanSite: quickReport });
    const result = await runRunner(deps);
    expect(seen.map((o) => o.profile?.mode)).toEqual(['quick', 'full', 'full']);
    expect(seen[0]?.profile).toMatchObject({ maxMs: 60_000, maxPages: 3, viewports: ['desktop'] });
    expect(seen[1]?.profile).toMatchObject({ maxMs: 360_000, maxPages: 20, viewports: ['desktop', 'mobile'] });
    expect(result.jobs.map((j) => j.mode)).toEqual(['quick', 'full', 'full']);
    expect(api.results().map((r) => r.body['mode'])).toEqual(['quick', 'full', 'full']);
  });

  it('claim kotası (pagesPerScan × viewports) site profilini daraltır; kotasız iş ortam sınırıyla taranır', async () => {
    const seen: ScanOptions[] = [];
    const jobs = [
      { id: 'free', host: 'magaza.com', mode: 'full', pagesPerScan: 3, viewports: 1 },
      { id: 'trial', host: 'ornek.com', mode: 'full', pagesPerScan: 20, viewports: 2 },
      { id: 'bozuk', host: 'diger.com', mode: 'full', pagesPerScan: 999, viewports: 2 },
    ];
    const { deps } = await setup({ jobs }, { scanSite: scriptedScan(manualClock(), seen) });
    await runRunner(deps);
    expect(seen[0]?.profile).toMatchObject({ mode: 'full', maxPages: 3, maxMs: 135_000, viewports: ['desktop'] });
    expect(seen[1]?.profile).toMatchObject({ maxPages: 20, maxMs: 360_000, viewports: ['desktop', 'mobile'] });
    // Aralık dışı kota yok sayılır (iş takılmaz): ortam sınırları.
    expect(seen[2]?.profile).toMatchObject({ maxPages: 20, maxMs: 360_000 });
  });

  it('modeOverride (--mode / RUNNER_MODE) işin modunu yok sayar', async () => {
    const seen: ScanOptions[] = [];
    const { deps } = await setup({ jobs: [{ id: 'o', host: 'magaza.com', mode: 'full' }] }, { scanSite: scriptedScan(manualClock(), seen), modeOverride: 'quick' });
    await runRunner(deps);
    expect(seen[0]?.profile?.mode).toBe('quick');
  });

  it('süre sınırına takılan tarama completed + partial olarak kaydedilir', async () => {
    const partial: ScanSite = async (url) => {
      const { report } = await fakeScan(url);
      return { report: { ...report, limits: { ...report.limits, timeLimitHit: true } }, scannable: true };
    };
    const { deps } = await setup({ jobs: [{ id: 'pt', host: 'magaza.com' }] }, { scanSite: partial });
    const result = await runRunner(deps);
    expect(result.jobs[0]).toMatchObject({ outcome: 'completed', partial: true });
  });
});

describe('pnpm runner (süreç)', () => {
  const runCli = (args: string[], env: Record<string, string>): Promise<{ code: number | null; stderr: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['--import', 'tsx', path.resolve('src/runner.ts'), ...args], {
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('close', (code) => resolve({ code, stderr }));
    });

  it('--claim-only: iş varsa diske yazar ve has_job=true; --fail-pending onu failed bildirir', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'runner-'));
    try {
      const mock = await startMockApi({ token: TOKEN, jobs: [{ id: 'cli-1', host: 'magaza.com' }] });
      api = mock;
      const env = { API_BASE: mock.baseUrl, RUNNER_TOKEN: TOKEN, RUNNER_STATE_DIR: dir, GITHUB_OUTPUT: path.join(dir, 'out.txt') };
      const claimed = await runCli(['--claim-only'], env);
      expect(claimed.code).toBe(0);
      expect(await readFile(path.join(dir, 'out.txt'), 'utf8')).toContain('has_job=true');
      expect(JSON.parse(await readFile(path.join(dir, 'claimed.json'), 'utf8'))).toEqual({ id: 'cli-1', host: 'magaza.com' });

      const failed = await runCli(['--fail-pending', 'Kurulum düştü'], env);
      expect(failed.code).toBe(0);
      expect(mock.results()[0]).toMatchObject({ jobId: 'cli-1', body: { status: 'failed', error: 'Kurulum düştü' } });

      const empty = await runCli(['--claim-only'], env);
      expect(empty.code).toBe(0);
      expect(await readFile(path.join(dir, 'out.txt'), 'utf8')).toContain('has_job=false');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('ortam eksikse 1 ile çıkar', async () => {
    const result = await runCli([], { API_BASE: '', RUNNER_TOKEN: '' });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('RUNNER_TOKEN');
  }, 30_000);
});
