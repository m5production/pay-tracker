import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { forbidden, notFound } from '../common/http/api-errors.js';
import { UnitOfWorkService } from '../database/unit-of-work.service.js';
import {
  AuditActorType,
  AuditObjectType,
  type Collection,
  CollectionStatus,
  type Note,
  type Prisma,
  type User,
  UserRole,
} from '../generated/prisma/client.js';

export const noteUpsertSchema = z.object({ body: z.string().trim().min(1).max(2000) });

type Tx = Prisma.TransactionClient;

function serialize(note: Note) {
  return {
    id: note.id,
    contributionId: note.contributionId,
    body: note.body,
    authorUserId: note.authorUserId,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    deletedAt: note.deletedAt,
  };
}

function auditPayload(note: Note): Prisma.InputJsonValue {
  return {
    contributionId: note.contributionId,
    body: note.body,
    authorUserId: note.authorUserId,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    deletedAt: note.deletedAt?.toISOString() ?? null,
  };
}

function assertCanWrite(actor: User, collection: Collection): void {
  if (actor.role === UserRole.admin) return;
  if (
    actor.role === UserRole.moderator &&
    (collection.status === CollectionStatus.draft || collection.status === CollectionStatus.active)
  ) {
    return;
  }
  forbidden();
}

async function loadCollectionForContribution(tx: Tx, contributionId: string) {
  const contribution = await tx.contribution.findUnique({ where: { id: contributionId } });
  if (!contribution) notFound();
  const collection = await tx.collection.findUnique({ where: { id: contribution.collectionId } });
  if (!collection) notFound();
  return { contribution, collection };
}

async function loadNote(tx: Tx, noteId: string) {
  const note = await tx.note.findFirst({
    where: { id: noteId, deletedAt: null },
    include: { contribution: true },
  });
  if (!note) notFound();
  const collection = await tx.collection.findUnique({
    where: { id: note.contribution.collectionId },
  });
  if (!collection) notFound();
  return { note, collection };
}

@Injectable()
export class NotesService {
  constructor(private readonly unitOfWork: UnitOfWorkService) {}

  create(actor: User, contributionId: string, input: z.output<typeof noteUpsertSchema>) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const { contribution, collection } = await loadCollectionForContribution(tx, contributionId);
      assertCanWrite(actor, collection);
      const note = await tx.note.create({
        data: { contributionId, body: input.body, authorUserId: actor.id },
      });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'contribution.note_added',
        objectType: AuditObjectType.note,
        objectId: note.id,
        collectionId: contribution.collectionId,
        after: auditPayload(note),
      });
      return serialize(note);
    });
  }

  update(actor: User, noteId: string, input: z.output<typeof noteUpsertSchema>) {
    return this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const { note: before, collection } = await loadNote(tx, noteId);
      assertCanWrite(actor, collection);
      const updated = await tx.note.updateMany({
        where: { id: noteId, deletedAt: null },
        data: { body: input.body },
      });
      if (updated.count !== 1) notFound();
      const after = await tx.note.findUniqueOrThrow({ where: { id: noteId } });
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'contribution.note_updated',
        objectType: AuditObjectType.note,
        objectId: noteId,
        collectionId: before.contribution.collectionId,
        before: auditPayload(before),
        after: auditPayload(after),
      });
      return serialize(after);
    });
  }

  async delete(actor: User, noteId: string) {
    await this.unitOfWork.execute(async ({ tx, recordAudit }) => {
      const { note, collection } = await loadNote(tx, noteId);
      assertCanWrite(actor, collection);
      const deletedAt = new Date();
      const updated = await tx.note.updateMany({
        where: { id: noteId, deletedAt: null },
        data: { deletedAt },
      });
      if (updated.count !== 1) notFound();
      await recordAudit({
        actorType: AuditActorType.user,
        actorUserId: actor.id,
        eventType: 'contribution.note_deleted',
        objectType: AuditObjectType.note,
        objectId: noteId,
        collectionId: note.contribution.collectionId,
        before: auditPayload(note),
        after: {
          contributionId: note.contributionId,
          deletedAt: deletedAt.toISOString(),
        },
      });
    });
  }
}
