import { describe, expect, it } from 'vitest';
import { createApiClient } from '../src/api-client.js';
import { createProgressReporter, sanitizeProgressUrl, type ProgressPayload } from '../src/progress.js';
import { startMockApi } from './mock-api.js';

const TOKEN = 'test-runner-token-0123456789';

function clock() {
  let t = 0;
  return { now: () => t, set: (ms: number) => { t = ms; } };
}

describe('ilerleme kalp atışı (progress.ts)', () => {
  it('aşama değişimi her zaman, aynı aşamadaki sayfa güncellemesi en az 2 sn aralıkla gönderilir', async () => {
    const c = clock();
    const sent: ProgressPayload[] = [];
    const r = createProgressReporter({ send: async (p) => { sent.push(p); }, hosts: ['magaza.com'], now: c.now });
    r.report({ stage: 'discovering', pagesDone: 0, pagesTotal: 0, currentUrl: 'https://magaza.com' });
    c.set(500);
    r.report({ stage: 'templates', pagesDone: 0, pagesTotal: 0, currentUrl: 'https://www.magaza.com' });
    c.set(900);
    r.report({ stage: 'scanning', pagesDone: 0, pagesTotal: 4, currentUrl: null });
    c.set(1_500);
    r.report({ stage: 'scanning', pagesDone: 1, pagesTotal: 4, currentUrl: 'https://magaza.com/p/1' }); // 0.6 sn: atlanır
    c.set(3_000);
    r.report({ stage: 'scanning', pagesDone: 2, pagesTotal: 4, currentUrl: 'https://magaza.com/p/2?utm=x#a' }); // 2.1 sn: gider
    c.set(4_000);
    r.report({ stage: 'scanning', pagesDone: 3, pagesTotal: 4, currentUrl: 'https://magaza.com/p/3' }); // 1 sn: atlanır
    c.set(4_200);
    r.report({ stage: 'finishing', pagesDone: 4, pagesTotal: 4, currentUrl: null });
    await r.flush();
    expect(sent.map((p) => `${p.stage}:${p.pagesDone}/${p.pagesTotal}`)).toEqual(['discovering:0/0', 'templates:0/0', 'scanning:0/4', 'scanning:2/4', 'finishing:4/4']);
    expect(sent.map((p) => p.elapsedMs)).toEqual([0, 500, 900, 3_000, 4_200]);
    expect(sent[3]?.currentUrl).toBe('https://magaza.com/p/2');
    expect(sent[1]?.currentUrl).toBe('https://www.magaza.com/');
  });

  it('sayfa olayı durumla tek gövdede, kısmaya takılmadan her sayfa için ayrı gider; sonraki kalp atışı kısılır', async () => {
    const c = clock();
    const sent: ProgressPayload[] = [];
    const r = createProgressReporter({ send: async (p) => { sent.push(p); }, hosts: ['magaza.com'], now: c.now });
    r.report({ stage: 'scanning', pagesDone: 0, pagesTotal: 3, currentUrl: null });
    for (const [i, path] of ['/', '/p/1', '/p/2'].entries()) {
      c.set(100 * (i + 1)); // 2 sn'den sık: kalp atışı olsaydı birleşirdi
      const update = { stage: 'scanning', pagesDone: i + 1, pagesTotal: 3, currentUrl: `https://magaza.com${path}` } as const;
      r.event('pageScanned', { url: path, findings: i, ms: 100, pagesDone: i + 1, pagesTotal: 3 }, update);
    }
    c.set(500);
    r.report({ stage: 'scanning', pagesDone: 3, pagesTotal: 3, currentUrl: null }); // olaydan 0.2 sn sonra: atlanır
    await r.flush();
    expect(sent.map((p) => `${p.stage}:${p.pagesDone}/${p.pagesTotal}`)).toEqual(['scanning:0/3', 'scanning:1/3', 'scanning:2/3', 'scanning:3/3']);
    expect(sent.slice(1).map((p) => p.events)).toEqual([
      [{ key: 'pageScanned', params: { url: '/', findings: 0, ms: 100, pagesDone: 1, pagesTotal: 3 } }],
      [{ key: 'pageScanned', params: { url: '/p/1', findings: 1, ms: 100, pagesDone: 2, pagesTotal: 3 } }],
      [{ key: 'pageScanned', params: { url: '/p/2', findings: 2, ms: 100, pagesDone: 3, pagesTotal: 3 } }],
    ]);
    expect(sent[2]?.currentUrl).toBe('https://magaza.com/p/1');
  });

  it('currentUrl: host dışı, özel şema ve bozuk adres null; sorgu/parça atılır', () => {
    const hosts = new Set(['magaza.com']);
    expect(sanitizeProgressUrl('https://cdn.baska.com/x', hosts)).toBeNull();
    expect(sanitizeProgressUrl('https://magaza.com.evil.io/', hosts)).toBeNull();
    expect(sanitizeProgressUrl('javascript:alert(1)', hosts)).toBeNull();
    expect(sanitizeProgressUrl('bozuk', hosts)).toBeNull();
    expect(sanitizeProgressUrl('https://WWW.Magaza.com/sepet?token=abc#x', hosts)).toBe('https://www.magaza.com/sepet');
  });

  it('gönderim hatası taramayı durdurmaz (report atmaz, flush reddetmez); art arda 3 hatadan sonra kapanır', async () => {
    const c = clock();
    let attempts = 0;
    const r = createProgressReporter({ send: async () => { attempts += 1; throw new Error('HTTP 503'); }, hosts: ['magaza.com'], now: c.now });
    const stages = ['discovering', 'templates', 'scanning', 'finishing'] as const;
    for (const [i, stage] of stages.entries()) {
      c.set(i * 3_000);
      expect(() => r.report({ stage, pagesDone: 0, pagesTotal: 0, currentUrl: null })).not.toThrow();
    }
    await expect(r.flush()).resolves.toBeUndefined();
    expect(attempts).toBe(3);
  });

  it('close() sonrası gelen güncellemeler gönderilmez (zaman aşımından sonra arka planda kalan tarama)', async () => {
    const sent: ProgressPayload[] = [];
    const r = createProgressReporter({ send: async (p) => { sent.push(p); }, hosts: ['magaza.com'] });
    r.report({ stage: 'discovering', pagesDone: 0, pagesTotal: 0, currentUrl: null });
    await r.flush();
    r.close();
    r.report({ stage: 'scanning', pagesDone: 1, pagesTotal: 2, currentUrl: null });
    await r.flush();
    expect(sent).toHaveLength(1);
  });

  it('api-client reportProgress: doğru uca X-Runner-Token ile gönderir; 2xx dışı ApiError', async () => {
    const ok = await startMockApi({ token: TOKEN, jobs: [] });
    const failing = await startMockApi({ token: TOKEN, jobs: [], progressStatus: 404 });
    try {
      const payload: ProgressPayload = { stage: 'scanning', pagesDone: 1, pagesTotal: 3, currentUrl: 'https://magaza.com/p/1', elapsedMs: 1234 };
      await createApiClient({ baseUrl: ok.baseUrl, token: TOKEN }).reportProgress('job/1', payload);
      expect(ok.progress()).toEqual([{ jobId: 'job/1', body: payload }]);
      await expect(createApiClient({ baseUrl: failing.baseUrl, token: TOKEN }).reportProgress('j', payload)).rejects.toMatchObject({ name: 'ApiError', status: 404 });
      expect(failing.progressAttempts()).toBe(1);
    } finally {
      await ok.close();
      await failing.close();
    }
  });
});
