import { Controller, Delete, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth-context.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { parseInput } from '../common/validation/parse-input.js';
import { NotesService, noteUpsertSchema } from './notes.service.js';

type R = FastifyRequest & { auth: AuthContext };
const idSchema = z.object({ value: z.uuid() });
const id = (value: string) => parseInput(idSchema, { value }).value;

@Controller()
@UseGuards(SessionAuthGuard, CsrfGuard)
export class NotesController {
  constructor(private readonly service: NotesService) {}

  @Post('contributions/:contributionId/notes')
  @HttpCode(201)
  create(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.service.create(
      req.auth.user,
      id(contributionId),
      parseInput(noteUpsertSchema, req.body),
    );
  }

  @Patch('notes/:noteId')
  update(@Req() req: R, @Param('noteId') noteId: string) {
    return this.service.update(req.auth.user, id(noteId), parseInput(noteUpsertSchema, req.body));
  }

  @Delete('notes/:noteId')
  @HttpCode(204)
  async delete(@Req() req: R, @Param('noteId') noteId: string) {
    await this.service.delete(req.auth.user, id(noteId));
  }
}
