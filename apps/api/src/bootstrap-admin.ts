import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { BootstrapAdminModule } from './bootstrap/bootstrap-admin.module.js';
import {
  BootstrapAdminService,
  loadBootstrapAdminConfig,
} from './bootstrap/bootstrap-admin.service.js';

async function main(): Promise<void> {
  const input = loadBootstrapAdminConfig();
  const context = await NestFactory.createApplicationContext(BootstrapAdminModule, {
    abortOnError: false,
    logger: false,
  });

  try {
    const result = await context.get(BootstrapAdminService).run(input);
    if (result === 'created') {
      console.log('Bootstrap admin created.');
    } else {
      console.log('An active admin already exists; bootstrap admin creation skipped.');
    }
  } finally {
    await context.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Bootstrap admin creation failed';
  console.error(message);
  process.exitCode = 1;
});
