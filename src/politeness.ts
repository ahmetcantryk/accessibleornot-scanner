import { parseRobots } from './robots-parser.js';
import { errorMessage, log } from './log.js';
import type { APIRequestContext } from 'playwright';
import { MIN_REQUEST_INTERVAL_MS, ROBOTS_UA_TOKEN } from './config.js';
import { safeGet } from './safe-request.js';
import type { RobotsSummary } from './types.js';

export interface Throttle {
  /** Bir sonraki istek için izin verilen ana kadar bekler. */
  readonly wait: () => Promise<void>;
  readonly count: () => number;
  /** robots.txt Crawl-delay daha büyükse aralığı büyütür (asla 1 sn'nin altına inmez). */
  readonly raiseInterval: (ms: number) => void;
}

/** Aynı host'a belge istekleri arasında en az `intervalMs` bırakan basit sıra. */
export function createThrottle(initialIntervalMs: number): Throttle {
  let intervalMs = initialIntervalMs;
  let nextAllowedAt = 0;
  let requests = 0;
  let chain: Promise<void> = Promise.resolve();
  const wait = (): Promise<void> => {
    const turn = chain.then(async () => {
      const delay = Math.max(0, nextAllowedAt - Date.now());
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      nextAllowedAt = Date.now() + intervalMs;
      requests += 1;
    });
    chain = turn;
    return turn;
  };
  const raiseInterval = (ms: number): void => {
    intervalMs = Math.max(intervalMs, ms);
  };
  return { wait, count: () => requests, raiseInterval };
}

export interface RobotsPolicy {
  readonly summary: RobotsSummary;
  readonly isAllowed: (url: string) => boolean;
  readonly intervalMs: number;
}

/**
 * robots.txt'i RFC 9309'a göre yorumlar: 4xx -> kısıtlama yok, 5xx/ağ hatası -> tamamen yasak (temkinli).
 */
export async function loadRobots(origin: string, request: APIRequestContext, throttle: Throttle): Promise<RobotsPolicy> {
  const robotsUrl = new URL('/robots.txt', origin).toString();
  await throttle.wait();
  try {
    const res = await safeGet(request, robotsUrl, { timeout: 15_000 });
    const status = res.status();
    if (status >= 400 && status < 500) {
      return buildPolicy('missing', () => true, null);
    }
    if (status >= 500) {
      return buildPolicy('unreachable', () => false, null);
    }
    const finalPath = new URL(res.url()).pathname;
    const contentType = res.headers()['content-type'] ?? '';
    if (finalPath !== '/robots.txt' || contentType.includes('text/html')) {
      // Örn. eski alan adı robots.txt'i yeni sitenin ana sayfasına yönlendiriyor: geçerli bir robots dosyası değil.
      log.warn(`[robots] ${robotsUrl} geçerli robots.txt döndürmedi (son URL ${res.url()}, ${contentType || 'tip yok'})`);
      return buildPolicy('missing', () => true, null);
    }
    const robots = parseRobots(res.url(), await res.text());
    const crawlDelay = robots.getCrawlDelay(ROBOTS_UA_TOKEN) ?? null;
    const isAllowed = (url: string): boolean => robots.isAllowed(url, ROBOTS_UA_TOKEN) !== false;
    return buildPolicy('ok', isAllowed, crawlDelay, origin);
  } catch (err) {
    log.warn(`[robots] ${robotsUrl} okunamadı: ${errorMessage(err)}`);
    return buildPolicy('unreachable', () => false, null);
  }
}

function buildPolicy(
  status: RobotsSummary['status'],
  isAllowed: (url: string) => boolean,
  crawlDelaySec: number | null,
  origin?: string,
): RobotsPolicy {
  const homeAllowed = origin ? isAllowed(new URL('/', origin).toString()) : isAllowed('/');
  const intervalMs = Math.max(MIN_REQUEST_INTERVAL_MS, (crawlDelaySec ?? 0) * 1000);
  return { summary: { status, crawlDelaySec, homeAllowed }, isAllowed, intervalMs };
}
