import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module.js';
import { PgBossService } from './pg-boss.service.js';

@Module({
  imports: [AppConfigModule],
  providers: [PgBossService],
  exports: [PgBossService],
})
export class JobsModule {}
