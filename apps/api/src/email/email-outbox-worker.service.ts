import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { z } from 'zod';
import { hashOpaqueToken } from '../auth/token.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { DatabaseService } from '../database/database.service.js';
import { InvitationStatus, type OutboxEvent, OutboxStatus } from '../generated/prisma/client.js';
import { PgBossService } from '../jobs/pg-boss.service.js';
import { decryptTokenFromOutbox, tokenEncryptionKey } from '../security/token-encryption.js';

const QUEUE_NAME = 'email-outbox-poller';
const BATCH_SIZE = 20;
const MAX_ATTEMPTS = 5;
const STALE_PROCESSING_TIMEOUT_MS = 10 * 60_000;

const invitationPayloadSchema = z.object({
  invitationId: z.uuid(),
  email: z.email(),
  displayName: z.string().nullable(),
  encryptedToken: z.string().min(16),
});
const passwordResetPayloadSchema = z.object({
  passwordResetTokenId: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  encryptedToken: z.string().min(16),
});

function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, msg, timestamp: new Date().toISOString(), ...fields })}\n`,
  );
}

@Injectable()
export class EmailOutboxWorkerService implements OnModuleInit {
  private transporter: Transporter | undefined;

  constructor(
    private readonly database: DatabaseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly pgBoss: PgBossService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.DATABASE_URL) {
      log('warn', 'email outbox worker disabled: DATABASE_URL is not configured');
      return;
    }

    await this.pgBoss.start();
    const boss = this.pgBoss.getClient();
    await boss.createQueue(QUEUE_NAME);
    await boss.schedule(QUEUE_NAME, '* * * * *', {}, { tz: 'UTC', missed: 'once' });
    await boss.work(QUEUE_NAME, async () => {
      await this.processPendingEvents();
    });
    log('info', 'email outbox worker started');
  }

  async recoverStaleProcessingEvents(now = new Date()): Promise<number> {
    const client = this.database.getClient();
    const recovered = await client.outboxEvent.updateMany({
      where: {
        status: OutboxStatus.processing,
        processingAt: { lt: new Date(now.getTime() - STALE_PROCESSING_TIMEOUT_MS) },
      },
      data: {
        status: OutboxStatus.pending,
        availableAt: now,
        processingAt: null,
        lastError: 'recovered stale processing event',
      },
    });
    if (recovered.count > 0) {
      log('warn', 'stale email outbox events recovered', { count: recovered.count });
    }
    return recovered.count;
  }

  async processPendingEvents(eventId?: string): Promise<number> {
    const client = this.database.getClient();
    await this.recoverStaleProcessingEvents();
    const candidates = await client.outboxEvent.findMany({
      where: {
        status: OutboxStatus.pending,
        availableAt: { lte: new Date() },
        ...(eventId ? { id: eventId } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
    });
    let processed = 0;

    for (const candidate of candidates) {
      const claimed = await client.outboxEvent.updateMany({
        where: { id: candidate.id, status: OutboxStatus.pending },
        data: {
          status: OutboxStatus.processing,
          processingAt: new Date(),
          attemptCount: { increment: 1 },
        },
      });
      if (claimed.count !== 1) continue;

      const event = await client.outboxEvent.findUniqueOrThrow({ where: { id: candidate.id } });
      try {
        const sent = await this.processEvent(event);
        await client.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: OutboxStatus.sent,
            processedAt: new Date(),
            lastError: sent ? null : 'skipped: token is no longer valid',
          },
        });
        processed += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 500) : 'send failed';
        const failed = event.attemptCount >= MAX_ATTEMPTS;
        await client.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: failed ? OutboxStatus.failed : OutboxStatus.pending,
            availableAt: new Date(Date.now() + 2 ** event.attemptCount * 30_000),
            lastError: message,
          },
        });
        log(failed ? 'error' : 'warn', 'email outbox event failed', {
          eventId: event.id,
          eventType: event.eventType,
          attemptCount: event.attemptCount,
        });
      }
    }

    return processed;
  }

  private getTransporter(): Transporter {
    this.transporter ??= nodemailer.createTransport({
      host: this.config.SMTP_HOST,
      port: this.config.SMTP_PORT,
      secure: this.config.SMTP_SECURE,
      ...(this.config.SMTP_USER
        ? { auth: { user: this.config.SMTP_USER, pass: this.config.SMTP_PASSWORD ?? '' } }
        : {}),
    });
    return this.transporter;
  }

  private async processEvent(event: OutboxEvent): Promise<boolean> {
    const transporter = this.getTransporter();

    if (event.eventType === 'email.invitation') {
      const payload = invitationPayloadSchema.parse(event.payload);
      const token = decryptTokenFromOutbox(payload.encryptedToken, tokenEncryptionKey(this.config));
      const invitation = await this.database.getClient().invitation.findUnique({
        where: { id: payload.invitationId },
      });
      if (
        !invitation ||
        invitation.status !== InvitationStatus.active ||
        invitation.expiresAt <= new Date() ||
        invitation.tokenHash !== hashOpaqueToken(token)
      ) {
        return false;
      }

      const url = new URL('/accept-invitation', this.config.WEB_ORIGIN);
      url.searchParams.set('token', token);
      await transporter.sendMail({
        from: this.config.SMTP_FROM,
        to: payload.email,
        subject: 'Приглашение в Pay Tracker',
        text: [
          `${payload.displayName ?? 'Здравствуйте'}, вас пригласили в Pay Tracker.`,
          '',
          `Перейдите по ссылке, чтобы активировать учётную запись: ${url.toString()}`,
          'Ссылка одноразовая и действует 7 дней.',
        ].join('\n'),
      });
      return true;
    }

    if (event.eventType === 'email.password_reset') {
      const payload = passwordResetPayloadSchema.parse(event.payload);
      const token = decryptTokenFromOutbox(payload.encryptedToken, tokenEncryptionKey(this.config));
      const resetToken = await this.database.getClient().passwordResetToken.findUnique({
        where: { id: payload.passwordResetTokenId },
        include: { user: true },
      });
      if (
        !resetToken ||
        resetToken.usedAt !== null ||
        resetToken.expiresAt <= new Date() ||
        resetToken.tokenHash !== hashOpaqueToken(token) ||
        resetToken.user.email.toLowerCase() !== payload.email.toLowerCase()
      ) {
        return false;
      }

      const url = new URL('/reset-password', this.config.WEB_ORIGIN);
      url.searchParams.set('token', token);
      await transporter.sendMail({
        from: this.config.SMTP_FROM,
        to: payload.email,
        subject: 'Сброс пароля Pay Tracker',
        text: [
          `${payload.displayName}, поступил запрос на сброс пароля.`,
          '',
          `Перейдите по ссылке, чтобы задать новый пароль: ${url.toString()}`,
          'Ссылка одноразовая и действует 1 час. Если вы не запрашивали сброс, проигнорируйте письмо.',
        ].join('\n'),
      });
      return true;
    }

    throw new Error('unsupported outbox event type');
  }
}
