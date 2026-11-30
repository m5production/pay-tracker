import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { AuthContext } from '../auth/auth-context.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { parseInput } from '../common/validation/parse-input.js';
import { myStatisticsQuerySchema, StatisticsService } from './statistics.service.js';

type AuthenticatedRequest = FastifyRequest & { auth: AuthContext };

@Controller('users/me')
@UseGuards(SessionAuthGuard)
export class StatisticsController {
  constructor(private readonly service: StatisticsService) {}

  @Get('statistics')
  getMyStatistics(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    return this.service.getMyStatistics(
      request.auth.user,
      parseInput(myStatisticsQuerySchema, query),
    );
  }
}
