import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { parseInput } from '../common/validation/parse-input.js';
import {
  ContributionsService,
  contributionCreateSchema,
  contributionQuerySchema,
  contributionRejectSchema,
  idempotencyKeySchema,
} from './contributions.service.js';

type R = FastifyRequest & { auth: AuthContext };
const idSchema = z.object({ value: z.uuid() });
const id = (value: string) => parseInput(idSchema, { value }).value;

@Controller()
@UseGuards(SessionAuthGuard)
export class ContributionsController {
  constructor(private readonly service: ContributionsService) {}

  @Get('collections/:collectionId/contributions')
  list(@Req() req: R, @Param('collectionId') collectionId: string, @Query() query: unknown) {
    return this.service.list(
      req.auth.user,
      id(collectionId),
      parseInput(contributionQuerySchema, query),
    );
  }

  @Post('collections/:collectionId/contributions')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async create(
    @Req() req: R,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('collectionId') collectionId: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    if (!key)
      throw new BadRequestException({
        code: 'idempotency_key_required',
        message: 'Idempotency-Key header is required',
      });
    const idempotencyKey = parseInput(z.object({ value: idempotencyKeySchema }), {
      value: key,
    }).value;
    const result = await this.service.create(
      req.auth.user,
      id(collectionId),
      idempotencyKey,
      parseInput(contributionCreateSchema, req.body),
    );
    reply.status(result.replayed ? 200 : 201);
    return result.contribution;
  }

  @Get('contributions/:contributionId')
  get(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.service.get(req.auth.user, id(contributionId));
  }

  @Post('contributions/:contributionId/confirm')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  confirm(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.service.confirm(req.auth.user, id(contributionId));
  }

  @Post('contributions/:contributionId/reject')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  reject(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.service.reject(
      req.auth.user,
      id(contributionId),
      parseInput(contributionRejectSchema, req.body ?? {}),
    );
  }

  @Post('contributions/:contributionId/revoke')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  revoke(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.service.revoke(req.auth.user, id(contributionId));
  }
}
