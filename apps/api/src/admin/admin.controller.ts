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
import { AdminGuard } from '../auth/admin.guard.js';
import type { AuthContext } from '../auth/auth-context.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { parseInput } from '../common/validation/parse-input.js';
import {
  AdminService,
  adminUserProfileUpdateSchema,
  adminUsersQuerySchema,
  invitationCreateSchema,
  invitationsQuerySchema,
  userRoleUpdateSchema,
} from './admin.service.js';

const uuidParamsSchema = z.object({ value: z.uuid() });
type AuthenticatedRequest = FastifyRequest & { auth: AuthContext };

function parseUuid(value: string): string {
  return parseInput(uuidParamsSchema, { value }).value;
}

@Controller('admin')
@UseGuards(SessionAuthGuard, AdminGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('users')
  listUsers(@Query() query: unknown) {
    return this.adminService.listUsers(parseInput(adminUsersQuerySchema, query));
  }

  @Get('users/:userId')
  getUser(@Param('userId') userId: string) {
    return this.adminService.getUser(parseUuid(userId));
  }

  @Patch('users/:userId/profile')
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  updateUserProfile(@Req() request: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.adminService.updateUserProfile(
      request.auth.user,
      parseUuid(userId),
      parseInput(adminUserProfileUpdateSchema, request.body),
    );
  }

  @Patch('users/:userId/role')
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  updateUserRole(@Req() request: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.adminService.updateUserRole(
      request.auth.user,
      parseUuid(userId),
      parseInput(userRoleUpdateSchema, request.body),
    );
  }

  @Delete('users/:userId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  async deleteUser(
    @Req() request: AuthenticatedRequest,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.adminService.deleteUser(request.auth.user, parseUuid(userId));
  }

  @Post('users/:userId/restore')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  restoreUser(@Req() request: AuthenticatedRequest, @Param('userId') userId: string) {
    return this.adminService.restoreUser(request.auth.user, parseUuid(userId));
  }

  @Get('invitations')
  listInvitations(@Query() query: unknown) {
    return this.adminService.listInvitations(parseInput(invitationsQuerySchema, query));
  }

  @Post('invitations')
  @HttpCode(201)
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  createInvitation(@Req() request: AuthenticatedRequest) {
    return this.adminService.createInvitation(
      request.auth.user,
      parseInput(invitationCreateSchema, request.body),
    );
  }

  @Post('invitations/:invitationId/resend')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  resendInvitation(
    @Req() request: AuthenticatedRequest,
    @Param('invitationId') invitationId: string,
  ) {
    return this.adminService.resendInvitation(request.auth.user, parseUuid(invitationId));
  }

  @Post('invitations/:invitationId/revoke')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, AdminGuard, CsrfGuard)
  revokeInvitation(
    @Req() request: AuthenticatedRequest,
    @Param('invitationId') invitationId: string,
  ) {
    return this.adminService.revokeInvitation(request.auth.user, parseUuid(invitationId));
  }
}
