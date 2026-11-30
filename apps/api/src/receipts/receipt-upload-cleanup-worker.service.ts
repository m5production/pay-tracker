import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { PgBossService } from '../jobs/pg-boss.service.js';
import { ReceiptUploadCleanupService } from './receipt-upload-cleanup.service.js';

const QUEUE_NAME = 'receipt-upload-cleanup';

function log(level: 'info' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, msg, timestamp: new Date().toISOString(), ...fields })}\n`,
  );
}

@Injectable()
export class ReceiptUploadCleanupWorkerService implements OnModuleInit {
  constructor(
    private readonly cleanup: ReceiptUploadCleanupService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly pgBoss: PgBossService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.DATABASE_URL) {
      log('error', 'receipt upload cleanup worker disabled: DATABASE_URL is not configured');
      return;
    }
    await this.pgBoss.start();
    const boss = this.pgBoss.getClient();
    await boss.createQueue(QUEUE_NAME);
    await boss.schedule(QUEUE_NAME, '*/15 * * * *', {}, { tz: 'UTC', missed: 'once' });
    await boss.work(QUEUE_NAME, async () => {
      await this.cleanup.cleanupExpiredUploads();
    });
    log('info', 'receipt upload cleanup worker started');
  }
}
