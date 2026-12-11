import { z } from 'zod';

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[)/i;

/** Taranacak adres: yalnız http(s), alan adı (IPv6 literal yok), bariz yerel adlar reddedilir. DNS kontrolü net-guard'da. */
export const TargetUrlSchema = z
  .string()
  .trim()
  .refine((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s) || /^https?:\/\//i.test(s), 'Yalnızca http(s) adresleri taranabilir.')
  .transform((s) => (/^https?:\/\//i.test(s) ? s : `https://${s}`))
  .pipe(z.url({ protocol: /^https?$/ }))
  .refine((s) => new URL(s).hostname.includes('.'), 'Geçerli bir alan adı gerekli (ör. ornek.com).')
  .refine((s) => !PRIVATE_HOST.test(new URL(s).hostname), 'Yalnızca herkese açık alan adları taranabilir.')
  .refine((s) => !new URL(s).username && !new URL(s).password, 'Adres kimlik bilgisi içeremez.');

export const CliInputSchema = z.object({
  url: TargetUrlSchema,
  outDir: z.string().min(1).default('reports'),
});

export type CliInput = z.infer<typeof CliInputSchema>;

export function formatZodError(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || 'girdi'}: ${i.message}`).join('; ');
}
