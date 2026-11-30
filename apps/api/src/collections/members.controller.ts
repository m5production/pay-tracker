import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { parseInput } from '../common/validation/parse-input.js';
import {
  MembersService,
  memberCreateSchema,
  memberQuerySchema,
  memberUpdateSchema,
} from './members.service.js';
import { ModeratorGuard } from './moderator.guard.js';

type R = FastifyRequest & { auth: AuthContext };
const idSchema = z.object({ value: z.uuid() });
const id = (value: string) => parseInput(idSchema, { value }).value;

@Controller('collections/:collectionId/members')
@UseGuards(SessionAuthGuard)
export class MembersController {
  constructor(private readonly service: MembersService) {}

  @Get()
  list(@Req() req: R, @Param('collectionId') collectionId: string, @Query() query: unknown) {
    return this.service.list(req.auth.user, id(collectionId), parseInput(memberQuerySchema, query));
  }

  @Post()
  @HttpCode(201)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  add(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.add(
      req.auth.user,
      id(collectionId),
      parseInput(memberCreateSchema, req.body),
    );
  }

  @Patch(':memberId')
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  update(
    @Req() req: R,
    @Param('collectionId') collectionId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.service.update(
      req.auth.user,
      id(collectionId),
      id(memberId),
      parseInput(memberUpdateSchema, req.body),
    );
  }

  @Delete(':memberId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  remove(
    @Req() req: R,
    @Param('collectionId') collectionId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.service.remove(req.auth.user, id(collectionId), id(memberId));
  }

  @Post(':memberId/restore')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  restore(
    @Req() req: R,
    @Param('collectionId') collectionId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.service.restore(req.auth.user, id(collectionId), id(memberId));
  }
}
