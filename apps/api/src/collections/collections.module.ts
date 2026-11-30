import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { CollectionsController } from './collections.controller.js';
import { CollectionsService } from './collections.service.js';
import { ModeratorGuard } from './moderator.guard.js';
@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [CollectionsController],
  providers: [CollectionsService, ModeratorGuard],
})
export class CollectionsModule {}
