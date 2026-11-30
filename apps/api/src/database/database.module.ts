import { Module } from '@nestjs/common';

import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseService } from './database.service.js';
import { UnitOfWorkService } from './unit-of-work.service.js';

@Module({
  imports: [AppConfigModule],
  providers: [DatabaseService, UnitOfWorkService],
  exports: [DatabaseService, UnitOfWorkService],
})
export class DatabaseModule {}
