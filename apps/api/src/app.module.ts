import { Module } from '@nestjs/common';

import { AdminModule } from './admin/admin.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CollectionsModule } from './collections/collections.module.js';
import { AppConfigModule } from './config/app-config.module.js';
import { ContributionsModule } from './contributions/contributions.module.js';
import { HealthModule } from './health/health.module.js';
import { NotesModule } from './notes/notes.module.js';
import { ReceiptsModule } from './receipts/receipts.module.js';
import { StatisticsModule } from './statistics/statistics.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    AppConfigModule,
    AdminModule,
    AuditModule,
    CollectionsModule,
    AuthModule,
    UsersModule,
    ContributionsModule,
    NotesModule,
    ReceiptsModule,
    StatisticsModule,
    HealthModule,
  ],
})
export class AppModule {}
