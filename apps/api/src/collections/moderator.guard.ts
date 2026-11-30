import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { AuthContext } from '../auth/auth-context.js';
import { forbidden, unauthenticated } from '../common/http/api-errors.js';
import { UserRole } from '../generated/prisma/client.js';

@Injectable()
export class ModeratorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const auth = context.switchToHttp().getRequest<FastifyRequest & { auth?: AuthContext }>().auth;
    if (!auth) unauthenticated();
    if (auth.user.role === UserRole.user) forbidden();
    return true;
  }
}
