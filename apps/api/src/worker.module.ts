import { Module } from '@nestjs/common';
import { CollectionsModule } from './collections/collections.module.js';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EmailModule } from './email/email.module.js';
import { CollectionCompletionWorkerService } from './jobs/collection-completion-worker.service.js';
import { JobsModule } from './jobs/jobs.module.js';
import { ReceiptStorageService } from './receipts/receipt-storage.service.js';
import { ReceiptUploadCleanupService } from './receipts/receipt-upload-cleanup.service.js';
import { ReceiptUploadCleanupWorkerService } from './receipts/receipt-upload-cleanup-worker.service.js';

@Module({
  imports: [AppConfigModule, DatabaseModule, JobsModule, EmailModule, CollectionsModule],
  providers: [
    ReceiptStorageService,
    ReceiptUploadCleanupService,
    ReceiptUploadCleanupWorkerService,
    CollectionCompletionWorkerService,
  ],
})
export class WorkerModule {}
