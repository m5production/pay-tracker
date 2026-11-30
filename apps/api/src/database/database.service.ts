import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly client: PrismaClient | undefined;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    if (config.DATABASE_URL) {
      this.client = new PrismaClient({
        adapter: new PrismaPg({
          connectionString: config.DATABASE_URL,
        }),
      });
    }
  }

  getClient(): PrismaClient {
    if (!this.client) {
      throw new Error('DATABASE_URL is not configured');
    }

    return this.client;
  }

  async transaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.getClient().$transaction(callback);
  }

  async ping(): Promise<boolean> {
    if (!this.client) {
      return false;
    }

    await this.client.$queryRaw`SELECT 1`;
    return true;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.$disconnect();
  }
}
