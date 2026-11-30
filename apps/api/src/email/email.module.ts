import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { EmailOutboxWorkerService } from './email-outbox-worker.service.js';

@Module({
  imports: [AppConfigModule, DatabaseModule],
  providers: [EmailOutboxWorkerService],
  exports: [EmailOutboxWorkerService],
})
export class EmailModule {}
