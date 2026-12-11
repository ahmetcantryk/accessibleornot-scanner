import { describe, expect, it } from 'vitest';
import type { APIRequestContext } from 'playwright';
import { safeGet } from '../src/safe-request.js';
import { completedPayload, MAX_RESULT_BYTES } from '../src/api-client.js';
import { DAILY_WINDOW_MS, emptyLedger, lastScanWithinWindow, pruneLedger, recordScan } from '../src/host-ledger.js';
import { createHostGuard, isPrivateIp, SsrfBlockedError } from '../src/net-guard.js';
import { mostCritical } from '../src/summary.js';
import { fakeReport } from './fixtures.js';

describe('SSRF: özel IP tespiti', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
    '::ffff:a9fe:a9fe', '64:ff9b::a00:1', '2002:c0a8:0101::1',
  ])('%s özel/ayrılmış', (ip) => expect(isPrivateIp(ip)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])('%s herkese açık', (ip) =>
    expect(isPrivateIp(ip)).toBe(false),
  );

  it('yönlendirme hedefi DNS ile özel adrese çözülüyorsa reddeder', async () => {
    const guard = createHostGuard(async (host) => (host === 'ic.ornek.com' ? ['93.184.216.34', '10.0.0.5'] : ['93.184.216.34']));
    expect(await guard.checkUrl('https://ornek.com/a')).toBeNull();
    expect(await guard.checkUrl('https://ic.ornek.com/')).toContain('10.0.0.5');
    expect(await guard.checkUrl('http://169.254.169.254/latest/meta-data')).toContain('IP');
    expect(await guard.checkUrl('https://servis.internal/')).toContain('Yerel');
    expect(await guard.checkUrl('file:///etc/passwd')).toContain('http');
  });

  it('DNS hatasında temkinli davranır (reddeder)', async () => {
    const guard = createHostGuard(async () => {
      throw new Error('ENOTFOUND');
    });
    expect(await guard.checkHost('yok.com')).toContain('DNS');
  });
});

describe('günlük host defteri', () => {
  const now = new Date('2026-10-07T12:00:00Z');
  it('24 saat içindeki taramayı bulur, www. önekini yok sayar, eskileri budar', () => {
    const ledger = recordScan(recordScan(emptyLedger(), 'www.magaza.com', now), 'eski.com', new Date(now.getTime() - DAILY_WINDOW_MS - 1));
    expect(lastScanWithinWindow(ledger, 'magaza.com', now)).toBe(now.toISOString());
    expect(lastScanWithinWindow(ledger, 'eski.com', now)).toBeNull();
    expect(Object.keys(pruneLedger(ledger, now).hosts)).toEqual(['magaza.com']);
  });
});

describe('summary ve sonuç gövdesi', () => {
  it('en kritik bulgular önce etki, sonra öncelikle sıralanır', () => {
    const report = fakeReport('https://magaza.com');
    expect(mostCritical(report.findings, 3).map((f) => f.ruleId)).toEqual(['button-name', 'image-alt', 'color-contrast']);
    expect(report.summary.totalFindings).toBe(report.findings.filter((f) => f.category === 'wcag').length);
    expect(report.summary.scoreReliable).toBe(true);
  });

  it('boyut sınırını aşan rapor sayfa ayrıntıları çıkarılarak gönderilir', () => {
    const report = fakeReport('https://magaza.com');
    const huge = { ...report, discovery: { ...report.discovery, notes: ['x'.repeat(MAX_RESULT_BYTES)] } };
    const normal = completedPayload(report);
    expect(normal.truncated).toBe(false);
    const slim = completedPayload({ ...huge, pages: report.pages });
    expect(slim.truncated).toBe(true);
    expect(slim.report.pages).toHaveLength(0);
    expect(slim.summary).toEqual(report.summary);
  });
});

describe('yönlendirme sonrası SSRF (safeGet)', () => {
  const fakeResponse = (url: string, status: number, location?: string) => ({
    url: () => url,
    status: () => status,
    headers: () => (location ? { location } : {}),
  });

  it('herkese açık host özel IP adresine yönlendirirse ikinci istek gönderilmez', async () => {
    const calls: string[] = [];
    const request = {
      get: async (url: string) => {
        calls.push(url);
        return fakeResponse(url, 302, 'http://169.254.169.254/latest/meta-data/');
      },
    } as unknown as APIRequestContext;
    const guard = createHostGuard(async () => ['93.184.216.34']);
    await expect(safeGet(request, 'https://magaza.com/', { timeout: 1000, guard })).rejects.toBeInstanceOf(SsrfBlockedError);
    expect(calls).toEqual(['https://magaza.com/']);
  });

  it('herkese açık yönlendirme zincirini izler ve son yanıtı döner', async () => {
    const hops: Record<string, ReturnType<typeof fakeResponse>> = {
      'https://a.com/': fakeResponse('https://a.com/', 301, 'https://www.a.com/'),
      'https://www.a.com/': fakeResponse('https://www.a.com/', 200),
    };
    const request = { get: async (url: string) => hops[url] } as unknown as APIRequestContext;
    const guard = createHostGuard(async () => ['93.184.216.34']);
    const res = await safeGet(request, 'https://a.com/', { timeout: 1000, guard });
    expect(res.url()).toBe('https://www.a.com/');
  });
});
