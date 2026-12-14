import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

/**
 * Claude erişimi. GitHub Actions'ta anahtar yoktur: iş kendi kısa ömürlü OIDC belgesini alır, SDK bunu Anthropic'te
 * geçici erişime çevirir (Workload Identity Federation; kural yalnız bu deponun main dalını kabul eder). Belge birkaç dakikada
 * eskidiği için her kontrolden hemen önce alınır. Yerelde ANTHROPIC_API_KEY kullanılır. İkisi de yoksa null: kontrol kapalı.
 */

const AUDIENCE = 'https://api.anthropic.com';
const TokenSchema = z.object({ value: z.string().min(1) });

const tokenFile = (env: NodeJS.ProcessEnv): string => path.join(env.RUNNER_TEMP ?? tmpdir(), 'aon-identity-token');

/** Kimlik belgesi işi bitince diskte kalmaz. */
export const forgetIdentity = (env: NodeJS.ProcessEnv = process.env): Promise<void> => rm(tokenFile(env), { force: true });

export async function claudeClient(env: NodeJS.ProcessEnv = process.env): Promise<Anthropic | null> {
  if (env.ANTHROPIC_API_KEY?.trim()) return new Anthropic();
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer || !env.ANTHROPIC_FEDERATION_RULE_ID?.trim()) return null;
  const res = await fetch(`${url}&audience=${encodeURIComponent(AUDIENCE)}`, { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GitHub kimlik belgesi alınamadı: HTTP ${res.status}`);
  const { value } = TokenSchema.parse(await res.json());
  const file = tokenFile(env);
  await writeFile(file, value, { mode: 0o600 });
  env.ANTHROPIC_IDENTITY_TOKEN_FILE = file;
  return new Anthropic();
}
