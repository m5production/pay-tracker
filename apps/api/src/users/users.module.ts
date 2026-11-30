import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { UsersController } from './users.controller.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [UsersController],
})
export class UsersModule {}
