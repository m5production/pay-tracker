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
  CollectionsService,
  collectionCreateSchema,
  collectionQuerySchema,
  collectionUpdateSchema,
  stagePreviewSchema,
  stageUpsertSchema,
} from './collections.service.js';
import { ModeratorGuard } from './moderator.guard.js';

type R = FastifyRequest & { auth: AuthContext };
const idSchema = z.object({ value: z.uuid() });
const id = (value: string) => parseInput(idSchema, { value }).value;

@Controller('collections')
@UseGuards(SessionAuthGuard)
export class CollectionsController {
  constructor(private readonly service: CollectionsService) {}
  @Get() list(@Req() req: R, @Query() query: unknown) {
    return this.service.list(req.auth.user, parseInput(collectionQuerySchema, query));
  }
  @Post() @HttpCode(201) @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard) create(
    @Req() req: R,
  ) {
    return this.service.create(req.auth.user, parseInput(collectionCreateSchema, req.body));
  }
  @Get(':collectionId') get(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.get(req.auth.user, id(collectionId));
  }
  @Patch(':collectionId') @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard) update(
    @Req() req: R,
    @Param('collectionId') collectionId: string,
  ) {
    return this.service.update(
      req.auth.user,
      id(collectionId),
      parseInput(collectionUpdateSchema, req.body),
    );
  }
  @Post(':collectionId/publish')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  publish(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.transition(req.auth.user, id(collectionId), 'publish');
  }
  @Post(':collectionId/complete')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  complete(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.transition(req.auth.user, id(collectionId), 'complete');
  }
  @Post(':collectionId/cancel')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  cancel(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.transition(req.auth.user, id(collectionId), 'cancel');
  }
  @Post(':collectionId/stages')
  @HttpCode(201)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  createStage(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.createStage(
      req.auth.user,
      id(collectionId),
      parseInput(stageUpsertSchema, req.body),
    );
  }
  @Patch(':collectionId/stages/:stageId')
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  updateStage(
    @Req() req: R,
    @Param('collectionId') collectionId: string,
    @Param('stageId') stageId: string,
  ) {
    return this.service.updateStage(
      req.auth.user,
      id(collectionId),
      id(stageId),
      parseInput(stageUpsertSchema, req.body),
    );
  }
  @Delete(':collectionId/stages/:stageId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  deleteStage(
    @Req() req: R,
    @Param('collectionId') collectionId: string,
    @Param('stageId') stageId: string,
  ) {
    return this.service.deleteStage(req.auth.user, id(collectionId), id(stageId));
  }
  @Post(':collectionId/stages/preview')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, ModeratorGuard, CsrfGuard)
  preview(@Req() req: R, @Param('collectionId') collectionId: string) {
    return this.service.previewStages(
      req.auth.user,
      id(collectionId),
      parseInput(stagePreviewSchema, req.body),
    );
  }
}
