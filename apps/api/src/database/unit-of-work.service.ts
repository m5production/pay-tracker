import { Injectable } from '@nestjs/common';
import type { AuditEvent, OutboxEvent, Prisma } from '../generated/prisma/client.js';

import { DatabaseService } from './database.service.js';

export type AuditEventWrite = Omit<Prisma.AuditEventUncheckedCreateInput, 'id' | 'occurredAt'>;
type AuditJsonField = NonNullable<AuditEventWrite['before']>;

export type OutboxEventWrite = Omit<
  Prisma.OutboxEventUncheckedCreateInput,
  'id' | 'createdAt' | 'processingAt' | 'processedAt' | 'attemptCount' | 'lastError' | 'status'
>;

const SENSITIVE_AUDIT_KEYS = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'token',
  'sessiontoken',
  'invitationtoken',
  'resettoken',
  'secret',
  'file',
  'filecontent',
  'filebytes',
  'receiptcontent',
  'objectkey',
]);

function isSensitiveAuditKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[-_]/gu, '');
  return SENSITIVE_AUDIT_KEYS.has(normalized) || normalized.endsWith('hash');
}

function sanitizeAuditValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item));
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !isSensitiveAuditKey(key))
        .map(([key, item]) => [key, sanitizeAuditValue(item)]),
    );
  }

  return value;
}

function sanitizeAuditData(data: AuditEventWrite): AuditEventWrite {
  return {
    ...data,
    ...(data.before === undefined
      ? {}
      : { before: sanitizeAuditValue(data.before) as AuditJsonField }),
    ...(data.after === undefined
      ? {}
      : { after: sanitizeAuditValue(data.after) as AuditJsonField }),
  };
}

export interface UnitOfWorkContext {
  readonly tx: Prisma.TransactionClient;
  recordAudit(data: AuditEventWrite): Promise<AuditEvent>;
  enqueueOutbox(data: OutboxEventWrite): Promise<OutboxEvent>;
}

@Injectable()
export class UnitOfWorkService {
  constructor(private readonly database: DatabaseService) {}

  async execute<T>(work: (context: UnitOfWorkContext) => Promise<T>): Promise<T> {
    return this.database.transaction(async (tx) => {
      const context: UnitOfWorkContext = {
        tx,
        recordAudit: (data) => tx.auditEvent.create({ data: sanitizeAuditData(data) }),
        enqueueOutbox: (data) => tx.outboxEvent.create({ data }),
      };

      return work(context);
    });
  }
}
