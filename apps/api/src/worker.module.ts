import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module.js';

@Module({
  imports: [AppConfigModule],
})
export class WorkerModule {}
