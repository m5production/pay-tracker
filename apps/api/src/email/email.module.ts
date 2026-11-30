import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { EmailOutboxWorkerService } from './email-outbox-worker.service.js';

@Module({
  imports: [AppConfigModule, DatabaseModule, JobsModule],
  providers: [EmailOutboxWorkerService],
  exports: [EmailOutboxWorkerService],
})
export class EmailModule {}
