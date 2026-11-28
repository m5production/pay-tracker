import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class HealthService {
  constructor(private readonly database: DatabaseService) {}

  async isReady(): Promise<boolean> {
    try {
      return await this.database.ping();
    } catch {
      return false;
    }
  }
}
