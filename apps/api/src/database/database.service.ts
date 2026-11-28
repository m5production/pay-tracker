import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool | undefined;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    if (config.DATABASE_URL) {
      this.pool = new Pool({
        connectionString: config.DATABASE_URL,
        connectionTimeoutMillis: 1_000,
        max: 1,
      });
    }
  }

  async ping(): Promise<boolean> {
    if (!this.pool) {
      return false;
    }

    await this.pool.query('SELECT 1');
    return true;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
