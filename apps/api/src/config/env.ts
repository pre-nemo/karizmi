import { isIP } from 'node:net';
import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../.env') });
loadDotenv();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((raw, ctx) => {
      const value = raw.trim();
      if (['false', '0', ''].includes(value)) return false as const;
      if (/^[1-9]$/.test(value)) return Number(value);
      const ranges = value.split(',').map((v) => v.trim());
      if (
        ranges.every((range) => {
          const [ip, bits, ...rest] = range.split('/');
          const version = isIP(ip);
          return (
            version !== 0 &&
            !rest.length &&
            /^[1-9]\d{0,2}$/.test(bits) &&
            Number(bits) <= (version === 4 ? 32 : 128)
          );
        })
      )
        return ranges;
      ctx.addIssue({ code: 'custom', message: 'Gunakan false, jumlah hop, atau CIDR proxy.' });
      return z.NEVER;
    }),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('127.0.0.1'),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  API_PUBLIC_URL: z.string().default('http://localhost:4000'),
  DATABASE_URL: z.string().min(1).default('pglite://./data/karizmi-dev'),
  DATABASE_ADMIN_URL: z.string().optional(),
  SESSION_SECRET: z
    .string()
    .min(32)
    .default('dev_session_secret_change_this_in_production_at_least_64_chars_0000'),
  CSRF_SECRET: z
    .string()
    .min(32)
    .default('dev_csrf_secret_change_this_in_production_at_least_64_chars_11111'),
  MFA_ENCRYPTION_KEY: z
    .string()
    .min(32)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  STUDENT_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(4),
  ENABLE_WORKERS: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  METRICS_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  METRICS_TOKEN: z.string().optional().default(''),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(`Invalid environment variables: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`);
    }
    const cfg = parsed.data;
    if (cfg.NODE_ENV === 'production') {
      const weak = (v: string) =>
        v.trim().length < 32 ||
        /^(dev_|ganti_dengan_|change[_-]?me|placeholder|example)|^(.{1,32})\1+$/i.test(v.trim()) ||
        new Set(v.trim()).size < 8;
      if (
        !/^postgres(ql)?:\/\//.test(cfg.DATABASE_URL) ||
        weak(cfg.SESSION_SECRET) ||
        weak(cfg.MFA_ENCRYPTION_KEY) ||
        cfg.SESSION_SECRET === cfg.MFA_ENCRYPTION_KEY ||
        !cfg.COOKIE_SECURE ||
        (cfg.METRICS_ENABLED && !cfg.METRICS_TOKEN.trim())
      ) {
        throw new Error(
          'Periksa PostgreSQL, rahasia sesi dan MFA, cookie aman, serta token metrik produksi.',
        );
      }
    }
    cachedEnv = parsed.data;
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
