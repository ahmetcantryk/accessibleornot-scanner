import { ApiError, type RunnerApi } from './api-client.js';
import { errorMessage, log } from './log.js';
import type { ShotFile } from './shot-math.js';

/**
 * Görüntüleri API'ye sırayla yükler (PUT /v1/scan-jobs/:id/assets/:name). Sonuç gönderiminden önce koşar;
 * hata asla işi düşürmez: yüklenemeyen görüntünün adı rapordan çıkar (withUploadedShots).
 * Uç yayında değilse (404/405/501) ya da kimlik reddedilirse (401/403) kalanlar denenmez.
 */

/** Yükleme aşamasının üst sınırı (sonuç gönderimi için runner payı korunur). */
export const SHOT_UPLOAD_MAX_MS = 30_000;

const STOP_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 405, 501]);

export interface UploadOptions {
  readonly maxMs: number;
  readonly now?: () => number;
}

export async function uploadShots(api: RunnerApi, jobId: string, files: readonly ShotFile[], options: UploadOptions): Promise<ReadonlySet<string>> {
  const now = options.now ?? Date.now;
  const deadline = now() + options.maxMs;
  const uploaded = new Set<string>();
  for (const file of files) {
    if (now() >= deadline) {
      log.warn(`[shots] yükleme süresi doldu; ${files.length - uploaded.size} görüntü gönderilmedi.`);
      break;
    }
    try {
      await api.uploadAsset(jobId, file);
      uploaded.add(file.name);
    } catch (err) {
      log.warn(`[shots] ${jobId} ${file.name} yüklenemedi: ${errorMessage(err)}`);
      if (err instanceof ApiError && err.status !== null && STOP_STATUSES.has(err.status)) break;
    }
  }
  return uploaded;
}
