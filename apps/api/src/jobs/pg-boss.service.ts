import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

function log(level: 'info' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, msg, timestamp: new Date().toISOString(), ...fields })}\n`,
  );
}

@Injectable()
export class PgBossService implements OnModuleInit, OnModuleDestroy {
  private boss: PgBoss | undefined;
  private startPromise: Promise<void> | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async onModuleInit(): Promise<void> {
    await this.start();
  }

  async start(): Promise<void> {
    const databaseUrl = this.config.DATABASE_URL;
    if (!databaseUrl) {
      log('error', 'background jobs disabled: DATABASE_URL is not configured');
      return;
    }
    if (!this.startPromise) {
      const startPromise = (async () => {
        if (this.boss) return;
        const boss = new PgBoss({ connectionString: databaseUrl });
        boss.on('error', (error) => log('error', 'pg-boss error', { error: error.message }));
        await boss.start();
        this.boss = boss;
        log('info', 'pg-boss started');
      })();
      this.startPromise = startPromise;
      try {
        await startPromise;
      } catch (error) {
        if (this.startPromise === startPromise) this.startPromise = undefined;
        throw error;
      }
      return;
    }
    await this.startPromise;
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss?.stop();
  }

  getClient(): PgBoss {
    if (!this.boss) throw new Error('pg-boss is not started');
    return this.boss;
  }
}
