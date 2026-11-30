import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module.js';
import { EmailModule } from './email/email.module.js';

@Module({
  imports: [AppConfigModule, EmailModule],
})
export class WorkerModule {}
