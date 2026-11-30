import type { MultipartFile } from '@fastify/multipart';
import { Injectable } from '@nestjs/common';
import { dateIsAfter, dateIsBefore, utcToday } from '../collections/stage-policy.js';
import {
  conflict,
  forbidden,
  notFound,
  payloadTooLarge,
  unsupportedMediaType,
} from '../common/http/api-errors.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  type Collection,
  CollectionStatus,
  ContributionStatus,
  Prisma,
  type Receipt,
  ReceiptContentType,
  type User,
  UserRole,
} from '../generated/prisma/client.js';
import { ReceiptStorageService } from './receipt-storage.service.js';

const MAX_SIZE = 10 * 1024 * 1024;
const UPLOAD_TTL_MS = 60 * 60 * 1000;
const contentTypeMap = new Map<string, ReceiptContentType>([
  ['image/jpeg', ReceiptContentType.image_jpeg],
  ['image/png', ReceiptContentType.image_png],
  ['image/heic', ReceiptContentType.image_heic],
  ['application/pdf', ReceiptContentType.application_pdf],
]);

function validMagic(buffer: Buffer, mime: string): boolean {
  if (mime === 'image/jpeg')
    return buffer.length > 2 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === 'image/png')
    return (
      buffer.length > 8 &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  if (mime === 'application/pdf') return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  if (mime === 'image/heic') {
    const type = buffer.subarray(4, 12).toString('ascii');
    return buffer.length > 12 && ['ftypheic', 'ftypheix', 'ftyphevc', 'ftypmif1'].includes(type);
  }
  return false;
}
function dayString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
function assertCollectionLifecycle(user: User, collection: Collection): void {
  const today = utcToday();
  const start = dayString(collection.startDate);
  const end = dayString(collection.endDate);
  if (collection.status === CollectionStatus.draft || dateIsBefore(today, start)) forbidden();
  if (collection.status === CollectionStatus.active) {
    if (dateIsAfter(today, end) && user.role !== UserRole.admin) forbidden();
    return;
  }
  if (user.role !== UserRole.admin) forbidden();
}

function withoutControlCharacters(value: string): string {
  return Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint < 32 || codePoint === 127 ? '_' : character;
  }).join('');
}

function contractType(type: ReceiptContentType): string {
  return type.replace('_', '/');
}
function serializeUpload(upload: {
  id: string;
  fileName: string;
  sizeBytes: number;
  contentType: ReceiptContentType;
  expiresAt: Date;
}) {
  return {
    receiptUploadId: upload.id,
    fileName: upload.fileName,
    sizeBytes: upload.sizeBytes,
    contentType: contractType(upload.contentType),
    expiresAt: upload.expiresAt,
  };
}
function serializeReceipt(receipt: {
  id: string;
  fileName: string;
  sizeBytes: number;
  contentType: ReceiptContentType;
  createdAt: Date;
}) {
  return {
    id: receipt.id,
    fileName: receipt.fileName,
    sizeBytes: receipt.sizeBytes,
    contentType: contractType(receipt.contentType),
    createdAt: receipt.createdAt,
  };
}

@Injectable()
export class ReceiptsService {
  constructor(
    private readonly unitOfWork: UnitOfWorkService,
    private readonly storage: ReceiptStorageService,
  ) {}

  private async readFile(
    part: MultipartFile | undefined,
  ): Promise<{ buffer: Buffer; fileName: string; mime: string; dbType: ReceiptContentType }> {
    if (!part) unsupportedMediaType('A receipt file is required');
    const mime = part.mimetype.toLowerCase();
    const dbType = contentTypeMap.get(mime);
    if (!dbType) unsupportedMediaType('Only JPG, PNG, HEIC and PDF receipts are supported');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of part.file) {
      const item = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += item.length;
      if (size > MAX_SIZE) payloadTooLarge('Receipt file must not exceed 10 MiB');
      chunks.push(item);
    }
    if (part.file.truncated) payloadTooLarge('Receipt file must not exceed 10 MiB');
    const buffer = Buffer.concat(chunks);
    if (buffer.length === 0 || buffer.length > MAX_SIZE)
      payloadTooLarge('Receipt file must not exceed 10 MiB');
    if (!validMagic(buffer, mime))
      unsupportedMediaType('File content does not match an allowed receipt type');
    const fileName = (part.filename || 'receipt')
      .replaceAll('\\', '_')
      .replaceAll('/', '_')
      .replaceAll('"', '_')
      .slice(0, 255);
    const safeFileName = withoutControlCharacters(fileName);
    return { buffer, fileName: safeFileName, mime, dbType };
  }

  private async cleanupUnreferencedObject(objectKey: string, receiptUploadId?: string) {
    try {
      await this.storage.delete(objectKey);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ level: 'warn', msg: 'unreferenced receipt object cleanup failed', receiptUploadId, timestamp: new Date().toISOString() })}\n`,
      );
    }
  }

  async createUpload(user: User, part: MultipartFile | undefined) {
    const file = await this.readFile(part);
    const objectKey = this.storage.createObjectKey();
    await this.storage.put(objectKey, file.buffer, file.mime);
    try {
      return await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
        const upload = await tx.receiptUpload.create({
          data: {
            userId: user.id,
            fileName: file.fileName,
            sizeBytes: file.buffer.length,
            contentType: file.dbType,
            objectKey,
            expiresAt: new Date(Date.now() + UPLOAD_TTL_MS),
          },
        });
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: user.id,
          eventType: 'receipt.temporary_uploaded',
          objectType: AuditObjectType.receipt,
          objectId: upload.id,
          after: {
            fileName: upload.fileName,
            sizeBytes: upload.sizeBytes,
            receiptUploadId: upload.id,
          },
        });
        return serializeUpload(upload);
      });
    } catch (error) {
      await this.cleanupUnreferencedObject(objectKey);
      throw error;
    }
  }

  private async loadContribution(tx: Prisma.TransactionClient, id: string) {
    const contribution = await tx.contribution.findUnique({
      where: { id },
      include: { receipt: true },
    });
    if (!contribution) notFound();
    return contribution;
  }
  private assertReceiptAccess(user: User, contribution: { userId: string }): void {
    if (user.role === UserRole.user && contribution.userId !== user.id) notFound();
  }

  private async validateReplacementTarget(
    tx: Prisma.TransactionClient,
    user: User,
    contributionId: string,
  ) {
    const initial = await this.loadContribution(tx, contributionId);
    await tx.$queryRaw`SELECT id FROM collections WHERE id = ${initial.collectionId}::uuid FOR UPDATE`;
    const collection = await tx.collection.findUnique({ where: { id: initial.collectionId } });
    if (!collection) notFound();
    await tx.$queryRaw`SELECT id FROM contributions WHERE id = ${contributionId}::uuid FOR UPDATE`;
    const contribution = await this.loadContribution(tx, contributionId);
    this.assertReceiptAccess(user, contribution);
    assertCollectionLifecycle(user, collection);
    if (contribution.status !== ContributionStatus.pending)
      conflict('Receipt can be replaced only while contribution is pending');
    return contribution;
  }

  async replace(user: User, contributionId: string, part: MultipartFile | undefined) {
    const file = await this.readFile(part);
    await this.unitOfWork.execute(async ({ tx }) => {
      await this.validateReplacementTarget(tx, user, contributionId);
    });

    const objectKey = this.storage.createObjectKey();
    await this.storage.put(objectKey, file.buffer, file.mime);
    let result: { receipt: Receipt; previousObjectKey: string | null };
    try {
      result = await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
        const contribution = await this.validateReplacementTarget(tx, user, contributionId);
        const receipt = contribution.receipt
          ? await tx.receipt.update({
              where: { contributionId },
              data: {
                fileName: file.fileName,
                sizeBytes: file.buffer.length,
                contentType: file.dbType,
                objectKey,
                uploadedByUserId: user.id,
              },
            })
          : await tx.receipt.create({
              data: {
                contributionId,
                fileName: file.fileName,
                sizeBytes: file.buffer.length,
                contentType: file.dbType,
                objectKey,
                uploadedByUserId: user.id,
              },
            });
        await recordAudit({
          actorType: AuditActorType.user,
          actorUserId: user.id,
          eventType: contribution.receipt ? 'receipt.replaced' : 'receipt.uploaded',
          objectType: AuditObjectType.receipt,
          objectId: receipt.id,
          collectionId: contribution.collectionId,
          before: contribution.receipt
            ? {
                fileName: contribution.receipt.fileName,
                sizeBytes: contribution.receipt.sizeBytes,
                receiptId: contribution.receipt.id,
                contributionId,
              }
            : Prisma.JsonNull,
          after: {
            fileName: receipt.fileName,
            sizeBytes: receipt.sizeBytes,
            receiptId: receipt.id,
            contributionId,
          },
        });
        return { receipt, previousObjectKey: contribution.receipt?.objectKey ?? null };
      });
    } catch (error) {
      await this.cleanupUnreferencedObject(objectKey);
      throw error;
    }

    if (result.previousObjectKey && result.previousObjectKey !== objectKey) {
      try {
        await this.storage.delete(result.previousObjectKey);
      } catch {
        process.stdout.write(
          `${JSON.stringify({ level: 'warn', msg: 'replaced receipt object cleanup failed', receiptId: result.receipt.id, timestamp: new Date().toISOString() })}\n`,
        );
      }
    }
    return serializeReceipt(result.receipt);
  }

  async metadata(user: User, contributionId: string) {
    return this.unitOfWork.execute(async ({ tx }) => {
      const contribution = await this.loadContribution(tx, contributionId);
      this.assertReceiptAccess(user, contribution);
      if (!contribution.receipt) notFound();
      return serializeReceipt(contribution.receipt);
    });
  }

  async download(user: User, contributionId: string) {
    const receipt = await this.unitOfWork.execute(async ({ tx }) => {
      const contribution = await this.loadContribution(tx, contributionId);
      this.assertReceiptAccess(user, contribution);
      if (!contribution.receipt) notFound();
      return contribution.receipt;
    });
    const object = await this.storage.get(receipt.objectKey);
    return {
      metadata: serializeReceipt(receipt),
      buffer: object.body,
      mime: contractType(receipt.contentType),
    };
  }
}
