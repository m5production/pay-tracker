import { Module } from '@nestjs/common';

import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { BootstrapAdminService } from './bootstrap-admin.service.js';

@Module({
  imports: [AppConfigModule, DatabaseModule],
  providers: [BootstrapAdminService],
})
export class BootstrapAdminModule {}
