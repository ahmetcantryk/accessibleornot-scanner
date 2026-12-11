import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

/**
 * Host başına günlük tam tarama sınırı (24 saatte 1). API de kontrol eder; bu ikinci kapıdır.
 * GitHub Actions'ta dosya actions/cache ile çalıştırmalar arasında taşınır (en iyi çaba);
 * önbellek yoksa en azından aynı çalıştırma içinde aynı host ikinci kez taranmaz.
 */

export const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

const LedgerSchema = z.object({ hosts: z.record(z.string(), z.string()) });
export type Ledger = z.infer<typeof LedgerSchema>;

export const emptyLedger = (): Ledger => ({ hosts: {} });

export const normalizeLedgerHost = (host: string): string => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/** Pencere dışına düşen kayıtları atar (yeni nesne döner). */
export function pruneLedger(ledger: Ledger, now: Date): Ledger {
  const fresh = Object.entries(ledger.hosts).filter(([, at]) => now.getTime() - Date.parse(at) < DAILY_WINDOW_MS);
  return { hosts: Object.fromEntries(fresh) };
}

/** Son tam tarama 24 saat içindeyse o zamanı, değilse null döner. */
export function lastScanWithinWindow(ledger: Ledger, host: string, now: Date): string | null {
  const at = ledger.hosts[normalizeLedgerHost(host)];
  if (!at) return null;
  return now.getTime() - Date.parse(at) < DAILY_WINDOW_MS ? at : null;
}

export function recordScan(ledger: Ledger, host: string, now: Date): Ledger {
  return { hosts: { ...ledger.hosts, [normalizeLedgerHost(host)]: now.toISOString() } };
}

export async function loadLedger(file: string, now: Date): Promise<Ledger> {
  try {
    const parsed = LedgerSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    return parsed.success ? pruneLedger(parsed.data, now) : emptyLedger();
  } catch {
    return emptyLedger();
  }
}

export async function saveLedger(file: string, ledger: Ledger): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(ledger, null, 2), 'utf8');
}
