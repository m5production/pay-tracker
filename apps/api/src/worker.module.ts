import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EmailModule } from './email/email.module.js';
import { ReceiptStorageService } from './receipts/receipt-storage.service.js';
import { ReceiptUploadCleanupService } from './receipts/receipt-upload-cleanup.service.js';
import { ReceiptUploadCleanupWorkerService } from './receipts/receipt-upload-cleanup-worker.service.js';

@Module({
  imports: [AppConfigModule, DatabaseModule, EmailModule],
  providers: [
    ReceiptStorageService,
    ReceiptUploadCleanupService,
    ReceiptUploadCleanupWorkerService,
  ],
})
export class WorkerModule {}
