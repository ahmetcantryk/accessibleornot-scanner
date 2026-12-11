import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Deniz'in `/v1/scan-jobs/*` uçlarını taklit eden sahte API (yalnız test). */

export interface RecordedResult {
  readonly jobId: string;
  readonly token: string | undefined;
  readonly body: Record<string, unknown>;
}

export interface RecordedProgress {
  readonly jobId: string;
  readonly body: Record<string, unknown>;
}

export interface RecordedAsset {
  readonly jobId: string;
  readonly name: string;
  readonly contentType: string | undefined;
  readonly bytes: number;
}

export interface MockApiOptions {
  readonly token: string;
  readonly jobs: readonly { id: string; host: string; mode?: string; pagesPerScan?: unknown; viewports?: unknown }[];
  /** Kuyruk boşken yanıt biçimi: 204 ya da 200 {success, data:null}. */
  readonly emptyStyle?: '204' | 'envelope-null';
  /** result ucunun ilk N çağrısı bu durum koduyla döner (yeniden deneme testi). */
  readonly resultFailures?: { readonly count: number; readonly status: number };
  readonly claimStatus?: number;
  /** progress ucu bu durum koduyla döner (ör. 404: uç henüz yayında değil, 503: geçici). */
  readonly progressStatus?: number;
  /** assets ucu: yoksa 404 (uç henüz yayında değil, eski API), doluysa bu durum kodu (200: kabul). */
  readonly assetStatus?: number;
}

export interface MockApi {
  readonly baseUrl: string;
  readonly claims: () => number;
  readonly results: () => readonly RecordedResult[];
  readonly resultAttempts: () => number;
  /** Başarıyla kaydedilen ilerleme çağrıları (geliş sırasıyla). */
  readonly progress: () => readonly RecordedProgress[];
  readonly progressAttempts: () => number;
  /** Olay sırası: "progress:<stage>" ve "result:<status>" (sözleşme sırası testi için). */
  readonly events: () => readonly string[];
  /** Kabul edilen görüntü yüklemeleri. */
  readonly assets: () => readonly RecordedAsset[];
  readonly assetAttempts: () => number;
  readonly close: () => Promise<void>;
}

async function readRaw(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

const PROGRESS_PATH = /^\/v1\/scan-jobs\/([^/]+)\/progress$/;
const ASSET_PATH = /^\/v1\/scan-jobs\/([^/]+)\/assets\/([^/]+)$/;
const RESULT_PATH =/^\/v1\/scan-jobs\/([^/]+)\/result$/;

export async function startMockApi(options: MockApiOptions): Promise<MockApi> {
  const queue = [...options.jobs];
  const results: RecordedResult[] = [];
  const progress: RecordedProgress[] = [];
  const events: string[] = [];
  let claims = 0;
  let resultAttempts = 0;
  let progressAttempts = 0;
  const assets: RecordedAsset[] = [];
  let assetAttempts = 0;

  const server: Server = createServer((req, res) => {
    void (async () => {
      const token = req.headers['x-runner-token'];
      const tokenValue = Array.isArray(token) ? token[0] : token;
      if (tokenValue !== options.token) return send(res, 401, { success: false, data: null, error: 'unauthorized' });
      const raw = await readRaw(req);
      const body = raw.toString('utf8');
      const assetMatch = ASSET_PATH.exec(req.url ?? '');
      if (req.method === 'PUT' && assetMatch?.[1] && assetMatch[2]) {
        assetAttempts += 1;
        const status = options.assetStatus ?? 404;
        if (status >= 300) return send(res, status, { success: false, data: null, error: 'asset' });
        const name = decodeURIComponent(assetMatch[2]);
        assets.push({ jobId: decodeURIComponent(assetMatch[1]), name, contentType: req.headers['content-type'], bytes: raw.length });
        events.push(`asset:${name}`);
        return send(res, status, { success: true, data: { name }, error: null });
      }
      if (req.method === 'POST' && req.url === '/v1/scan-jobs/claim') {
        claims += 1;
        if (options.claimStatus) return send(res, options.claimStatus, { success: false, data: null, error: 'x' });
        const job = queue.shift();
        if (job) return send(res, 200, { success: true, data: job, error: null });
        return options.emptyStyle === 'envelope-null' ? send(res, 200, { success: true, data: null, error: null }) : send(res, 204);
      }
      const progressMatch = PROGRESS_PATH.exec(req.url ?? '');
      if (req.method === 'POST' && progressMatch?.[1]) {
        progressAttempts += 1;
        if (options.progressStatus) return send(res, options.progressStatus, { success: false, data: null, error: 'progress' });
        const parsed = JSON.parse(body) as Record<string, unknown>;
        progress.push({ jobId: decodeURIComponent(progressMatch[1]), body: parsed });
        events.push(`progress:${String(parsed['stage'])}`);
        return send(res, 200, { success: true, data: null, error: null });
      }
      const match = RESULT_PATH.exec(req.url ?? '');
      if (req.method === 'POST' && match?.[1]) {
        resultAttempts += 1;
        const failures = options.resultFailures;
        if (failures && resultAttempts <= failures.count) return send(res, failures.status, { success: false, data: null, error: 'temporary' });
        const parsed = JSON.parse(body) as Record<string, unknown>;
        results.push({ jobId: decodeURIComponent(match[1]), token: tokenValue, body: parsed });
        events.push(`result:${String(parsed['status'])}`);
        return send(res, 200, { success: true, data: { id: match[1] }, error: null });
      }
      return send(res, 404, { success: false, data: null, error: 'not_found' });
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    claims: () => claims,
    results: () => results,
    resultAttempts: () => resultAttempts,
    progress: () => progress,
    progressAttempts: () => progressAttempts,
    events: () => events,
    assets: () => assets,
    assetAttempts: () => assetAttempts,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
