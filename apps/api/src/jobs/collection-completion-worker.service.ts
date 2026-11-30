import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { CollectionsService } from '../collections/collections.service.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { PgBossService } from './pg-boss.service.js';

const QUEUE_NAME = 'collection-auto-completion';

function log(level: 'info' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, msg, timestamp: new Date().toISOString(), ...fields })}\n`,
  );
}

@Injectable()
export class CollectionCompletionWorkerService implements OnModuleInit {
  constructor(
    private readonly collections: CollectionsService,
    private readonly pgBoss: PgBossService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.DATABASE_URL) return;
    await this.pgBoss.start();
    const boss = this.pgBoss.getClient();
    await boss.createQueue(QUEUE_NAME);
    await boss.schedule(QUEUE_NAME, '0 0 * * *', {}, { tz: 'UTC', missed: 'once' });
    await boss.work(QUEUE_NAME, async () => {
      const completed = await this.collections.completeExpiredCollections();
      log('info', 'automatic collection completion finished', { completed });
    });
    log('info', 'collection completion worker started', { schedule: '0 0 * * *', timezone: 'UTC' });
  }
}
