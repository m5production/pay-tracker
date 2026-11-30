import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { ReceiptUploadCleanupService } from './receipt-upload-cleanup.service.js';

const QUEUE_NAME = 'receipt-upload-cleanup';

function log(level: 'info' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, msg, timestamp: new Date().toISOString(), ...fields })}\n`,
  );
}

@Injectable()
export class ReceiptUploadCleanupWorkerService implements OnModuleInit, OnModuleDestroy {
  private boss: PgBoss | undefined;

  constructor(
    private readonly cleanup: ReceiptUploadCleanupService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.DATABASE_URL) {
      log('error', 'receipt upload cleanup worker disabled: DATABASE_URL is not configured');
      return;
    }
    this.boss = new PgBoss({ connectionString: this.config.DATABASE_URL });
    this.boss.on('error', (error) => log('error', 'pg-boss error', { error: error.message }));
    await this.boss.start();
    await this.boss.createQueue(QUEUE_NAME);
    await this.boss.schedule(QUEUE_NAME, '*/15 * * * *', {}, { tz: 'UTC', missed: 'once' });
    await this.boss.work(QUEUE_NAME, async () => {
      await this.cleanup.cleanupExpiredUploads();
    });
    log('info', 'receipt upload cleanup worker started');
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss?.stop();
  }
}
