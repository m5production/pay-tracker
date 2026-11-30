import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AppConfigModule } from '../config/app-config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { ReceiptStorageService } from './receipt-storage.service.js';
import { ReceiptsController } from './receipts.controller.js';
import { ReceiptsService } from './receipts.service.js';

@Module({
  imports: [AppConfigModule, AuthModule, DatabaseModule],
  controllers: [ReceiptsController],
  providers: [ReceiptsService, ReceiptStorageService],
  exports: [ReceiptStorageService],
})
export class ReceiptsModule {}
