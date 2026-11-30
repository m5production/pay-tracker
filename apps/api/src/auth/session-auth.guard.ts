import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { unauthenticated } from '../common/http/api-errors.js';
import { DatabaseService } from '../database/database.service.js';
import { UserStatus } from '../generated/prisma/client.js';
import { type AuthContext, SESSION_COOKIE_NAME, SESSION_IDLE_TIMEOUT_MS } from './auth-context.js';
import { csrfTokenForSessionToken, hashOpaqueToken } from './token.js';

export type AuthenticatedFastifyRequest = FastifyRequest & { auth?: AuthContext };

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedFastifyRequest>();
    const sessionToken = request.cookies[SESSION_COOKIE_NAME];

    if (!sessionToken) {
      unauthenticated();
    }

    const tokenHash = hashOpaqueToken(sessionToken);
    const session = await this.database.getClient().session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    const now = new Date();

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      session.user.status !== UserStatus.active ||
      session.user.deletedAt !== null
    ) {
      unauthenticated();
    }

    const expiresAt = new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS);
    const extended = await this.database.getClient().session.updateMany({
      where: {
        id: session.id,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        lastSeenAt: now,
        expiresAt,
      },
    });

    if (extended.count !== 1) {
      unauthenticated();
    }

    const response = context.switchToHttp().getResponse<FastifyReply>();
    response.setCookie(SESSION_COOKIE_NAME, sessionToken, {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      expires: expiresAt,
    });

    request.auth = {
      user: session.user,
      session: { ...session, lastSeenAt: now, expiresAt },
      sessionToken,
      csrfToken: csrfTokenForSessionToken(sessionToken),
    };

    return true;
  }
}
