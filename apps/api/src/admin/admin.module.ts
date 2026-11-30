import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

@Module({
  imports: [AppConfigModule, AuthModule, DatabaseModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
