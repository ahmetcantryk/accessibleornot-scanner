import type { APIRequestContext, APIResponse } from 'playwright';
import { hostGuard, SsrfBlockedError, type HostGuard } from './net-guard.js';

export const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export interface SafeGetOptions {
  readonly timeout: number;
  readonly guard?: HostGuard;
}

/**
 * Yönlendirmeleri elle izleyen GET: her adımda hedef host DNS'i özel aralığa düşüyor mu bakılır,
 * düşüyorsa istek gönderilmeden SsrfBlockedError atılır. Dönen yanıtın `url()`'i son adımdır.
 */
export async function safeGet(request: APIRequestContext, url: string, options: SafeGetOptions): Promise<APIResponse> {
  const guard = options.guard ?? hostGuard;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const reason = await guard.checkUrl(current);
    if (reason) throw new SsrfBlockedError(reason);
    const res = await request.get(current, { timeout: options.timeout, failOnStatusCode: false, maxRedirects: 0 });
    const location = res.headers()['location'];
    if (!REDIRECT_STATUSES.has(res.status()) || !location) return res;
    current = new URL(location, current).toString();
  }
  throw new Error(`Çok fazla yönlendirme (>${MAX_REDIRECTS}): ${url}`);
}
