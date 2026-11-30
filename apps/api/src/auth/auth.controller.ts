import { Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { parseInput } from '../common/validation/parse-input.js';
import {
  AuthService,
  invitationAcceptSchema,
  loginSchema,
  passwordChangeSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  type RequestMetadata,
} from './auth.service.js';
import { type AuthContext, SESSION_COOKIE_NAME } from './auth-context.js';
import { CsrfGuard } from './csrf.guard.js';
import { SessionAuthGuard } from './session-auth.guard.js';
import { csrfTokenForSessionToken } from './token.js';

type AuthenticatedRequest = FastifyRequest & { auth: AuthContext };

function requestMetadata(request: FastifyRequest): RequestMetadata {
  const userAgentHeader = request.headers['user-agent'];
  const userAgent = Array.isArray(userAgentHeader) ? userAgentHeader[0] : userAgentHeader;
  const metadata: RequestMetadata = { ipAddress: request.ip };
  if (userAgent) metadata.userAgent = userAgent;
  return metadata;
}

function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date): void {
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    expires: expiresAt,
  });
}

function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
  });
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const input = parseInput(loginSchema, request.body);
    const issued = await this.authService.login(input, requestMetadata(request));
    const csrfToken = csrfTokenForSessionToken(issued.sessionToken);
    setSessionCookie(reply, issued.sessionToken, issued.session.expiresAt);
    return this.authService.sessionResponse(issued, csrfToken);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.authService.logout(request.auth, requestMetadata(request));
    clearSessionCookie(reply);
  }

  @Get('session')
  @UseGuards(SessionAuthGuard)
  getSession(@Req() request: AuthenticatedRequest) {
    return this.authService.getSessionResponse(request.auth);
  }

  @Post('password-reset/request')
  @HttpCode(202)
  async requestPasswordReset(@Req() request: FastifyRequest) {
    const input = parseInput(passwordResetRequestSchema, request.body);
    await this.authService.requestPasswordReset(input, requestMetadata(request));
    return { message: 'If the email exists, a password reset link has been sent' };
  }

  @Post('password-reset/confirm')
  @HttpCode(204)
  async confirmPasswordReset(@Req() request: FastifyRequest): Promise<void> {
    const input = parseInput(passwordResetConfirmSchema, request.body);
    await this.authService.confirmPasswordReset(input, requestMetadata(request));
  }

  @Post('password/change')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async changePassword(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const input = parseInput(passwordChangeSchema, request.body);
    const rotated = await this.authService.changePassword(
      request.auth,
      input,
      requestMetadata(request),
    );
    setSessionCookie(reply, rotated.sessionToken, rotated.expiresAt);
  }

  @Post('invitations/accept')
  @HttpCode(200)
  async acceptInvitation(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const input = parseInput(invitationAcceptSchema, request.body);
    const issued = await this.authService.acceptInvitation(input, requestMetadata(request));
    const csrfToken = csrfTokenForSessionToken(issued.sessionToken);
    setSessionCookie(reply, issued.sessionToken, issued.session.expiresAt);
    return this.authService.sessionResponse(issued, csrfToken);
  }
}
