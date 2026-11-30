import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { forbidden, unauthenticated } from '../common/http/api-errors.js';
import { UserRole } from '../generated/prisma/client.js';
import type { AuthContext } from './auth-context.js';

type AdminRequest = FastifyRequest & { auth?: AuthContext };

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AdminRequest>();

    if (!request.auth) {
      unauthenticated();
    }

    if (request.auth.user.role !== UserRole.admin) {
      forbidden();
    }

    return true;
  }
}
