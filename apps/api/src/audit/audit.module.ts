import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { AuditController, CollectionAuditController } from './audit.controller.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [AuditController, CollectionAuditController],
})
export class AuditModule {}
