import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { ReceiptStorageService } from './receipt-storage.service.js';

const BATCH_SIZE = 50;

function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, msg, timestamp: new Date().toISOString(), ...fields })}\n`,
  );
}

@Injectable()
export class ReceiptUploadCleanupService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: ReceiptStorageService,
  ) {}

  async cleanupExpiredUploads(now = new Date()): Promise<number> {
    const client = this.database.getClient();
    const candidates = await client.receiptUpload.findMany({
      where: { usedAt: null, expiresAt: { lte: now } },
      orderBy: { expiresAt: 'asc' },
      take: BATCH_SIZE,
    });
    let cleaned = 0;

    for (const candidate of candidates) {
      const locked = await this.database.transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM receipt_uploads
          WHERE id = ${candidate.id}::uuid AND used_at IS NULL AND expires_at <= ${now}
          FOR UPDATE
        `;
        return rows.length === 1;
      });
      if (!locked) continue;

      try {
        await this.storage.delete(candidate.objectKey);
      } catch (error) {
        log('error', 'expired receipt upload object cleanup failed', {
          receiptUploadId: candidate.id,
          error: error instanceof Error ? error.message : 'unknown error',
        });
        continue;
      }
      const deleted = await client.receiptUpload.deleteMany({
        where: { id: candidate.id, usedAt: null, expiresAt: { lte: now } },
      });
      if (deleted.count === 1) cleaned += 1;
    }

    if (cleaned > 0) log('info', 'expired receipt uploads cleaned', { count: cleaned });
    return cleaned;
  }
}
