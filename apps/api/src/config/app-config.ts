import { z } from 'zod';

const appConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(8000),
  DATABASE_URL: z.string().min(1).optional(),
  WEB_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_SECURE: z
    .preprocess((value) => value === 'true' || value === true, z.boolean())
    .default(false),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.string().min(1).default('Pay Tracker <noreply@pay-tracker.local>'),
  TOKEN_ENCRYPTION_KEY: z.string().min(1).optional(),
  S3_ENDPOINT: z.string().min(1).default('http://127.0.0.1:9000'),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('pay-tracker-receipts'),
  S3_ACCESS_KEY: z.string().min(1).default('pay_tracker_dev'),
  S3_SECRET_KEY: z.string().min(1).default('pay_tracker_dev_password'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type AppConfig = z.infer<typeof appConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = appConfigSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  if (result.data.NODE_ENV === 'production') {
    const required = [
      'TOKEN_ENCRYPTION_KEY',
      'S3_ENDPOINT',
      'S3_REGION',
      'S3_BUCKET',
      'S3_ACCESS_KEY',
      'S3_SECRET_KEY',
    ];
    const missing = required.filter((key) => !env[key]);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment configuration: ${missing.join(', ')} must be configured explicitly in production`,
      );
    }
  }

  return result.data;
}

export const APP_CONFIG = Symbol('APP_CONFIG');
