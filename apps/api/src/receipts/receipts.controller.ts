import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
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
import { ReceiptsService } from './receipts.service.js';

type R = FastifyRequest & { auth: AuthContext };
const idSchema = z.object({ value: z.uuid() });
const id = (value: string) => parseInput(idSchema, { value }).value;

@Controller()
@UseGuards(SessionAuthGuard)
export class ReceiptsController {
  constructor(private readonly service: ReceiptsService) {}

  private async multipartFile(req: R) {
    try {
      return await req.file();
    } catch {
      throw new BadRequestException({
        code: 'validation_failed',
        message: 'Invalid multipart form data',
      });
    }
  }

  @Post('receipt-uploads')
  @HttpCode(201)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  createUpload(@Req() req: R) {
    return this.multipartFile(req).then((part) => this.service.createUpload(req.auth.user, part));
  }

  @Put('contributions/:contributionId/receipt')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  replace(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.multipartFile(req).then((part) =>
      this.service.replace(req.auth.user, id(contributionId), part),
    );
  }

  @Get('contributions/:contributionId/receipt/metadata')
  metadata(@Req() req: R, @Param('contributionId') contributionId: string) {
    return this.service.metadata(req.auth.user, id(contributionId));
  }

  @Get('contributions/:contributionId/receipt')
  async download(
    @Req() req: R,
    @Res() reply: FastifyReply,
    @Param('contributionId') contributionId: string,
  ) {
    const result = await this.service.download(req.auth.user, id(contributionId));
    const fallbackFileName = result.metadata.fileName.replace(/[^\x20-\x7e]/gu, '_');
    const encodedFileName = encodeURIComponent(result.metadata.fileName).replaceAll("'", '%27');
    return reply
      .header('content-type', result.mime)
      .header(
        'content-disposition',
        `attachment; filename="${fallbackFileName}"; filename*=UTF-8''${encodedFileName}`,
      )
      .send(result.buffer);
  }
}
