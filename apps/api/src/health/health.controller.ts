import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';

import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  getLiveness(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  async getReadiness(): Promise<{ status: 'ok' }> {
    if (!(await this.health.isReady())) {
      throw new ServiceUnavailableException({
        code: 'readiness_check_failed',
        message: 'API dependencies are not ready',
      });
    }

    return { status: 'ok' };
  }
}
