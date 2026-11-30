import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { CollectionsController } from './collections.controller.js';
import { CollectionsService } from './collections.service.js';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';
import { ModeratorGuard } from './moderator.guard.js';
@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [CollectionsController, MembersController],
  providers: [CollectionsService, MembersService, ModeratorGuard],
  exports: [CollectionsService],
})
export class CollectionsModule {}
