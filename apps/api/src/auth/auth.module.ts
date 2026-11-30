import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { AdminGuard } from './admin.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfGuard } from './csrf.guard.js';
import { SessionAuthGuard } from './session-auth.guard.js';

@Module({
  imports: [AppConfigModule, DatabaseModule],
  controllers: [AuthController],
  providers: [AuthService, SessionAuthGuard, CsrfGuard, AdminGuard],
  exports: [AuthService, SessionAuthGuard, CsrfGuard, AdminGuard],
})
export class AuthModule {}
