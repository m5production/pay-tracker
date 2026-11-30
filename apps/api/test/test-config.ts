import type { AppConfig } from '../src/config/app-config.js';

export function createTestConfig(databaseUrl: string | undefined): AppConfig {
  return {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: 8000,
    ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}),
    WEB_ORIGIN: 'http://localhost:5173',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: 1025,
    SMTP_SECURE: false,
    SMTP_FROM: 'Pay Tracker <noreply@example.com>',
    LOG_LEVEL: 'silent',
  };
}
