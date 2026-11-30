import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { invalidCsrfToken, unauthenticated } from '../common/http/api-errors.js';
import type { AuthContext } from './auth-context.js';
import { safeEqual } from './token.js';

type CsrfRequest = FastifyRequest & { auth?: AuthContext };

@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<CsrfRequest>();
    const auth = request.auth;

    if (!auth) {
      unauthenticated();
    }

    const header = request.headers['x-csrf-token'];
    const token = Array.isArray(header) ? header[0] : header;

    if (!token || !safeEqual(token, auth.csrfToken)) {
      invalidCsrfToken();
    }

    return true;
  }
}
