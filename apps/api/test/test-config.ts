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
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'pay-tracker-receipts-test',
    S3_ACCESS_KEY: 'pay_tracker_dev',
    S3_SECRET_KEY: 'pay_tracker_dev_password',
    LOG_LEVEL: 'silent',
  };
}
