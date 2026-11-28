import 'reflect-metadata';
import 'dotenv/config';

import { NestFactory } from '@nestjs/core';

import { WorkerModule } from './worker.module.js';

const app = await NestFactory.createApplicationContext(WorkerModule, {
  logger: false,
});

app.enableShutdownHooks();

const keepAlive = setInterval(() => undefined, 60_000);
process.stdout.write(
  `${JSON.stringify({ level: 'info', msg: 'worker started', timestamp: new Date().toISOString() })}\n`,
);

async function shutdown(signal: string): Promise<void> {
  process.stdout.write(
    `${JSON.stringify({ level: 'info', msg: 'worker stopping', signal, timestamp: new Date().toISOString() })}\n`,
  );
  clearInterval(keepAlive);
  await app.close();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
