import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { AuditController } from './audit.controller.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [AuditController],
})
export class AuditModule {}
