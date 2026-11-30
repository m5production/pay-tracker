import 'reflect-metadata';

import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from './app.module.js';
import { ProblemDetailsFilter } from './common/http/problem-details.filter.js';
import { type AppConfig, loadConfig } from './config/app-config.js';
import { createRateLimitHook } from './security/rate-limit.js';

export async function createApiApp(config?: AppConfig): Promise<NestFastifyApplication> {
  const resolvedConfig = config ?? loadConfig();
  const adapter = new FastifyAdapter({
    bodyLimit: 11_534_336,
    genReqId: () => randomUUID(),
    trustProxy: 'loopback, linklocal, uniquelocal',
    logger: {
      level: resolvedConfig.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'body.password',
          'body.currentPassword',
          'body.newPassword',
          'body.token',
        ],
        censor: '[redacted]',
      },
    },
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    abortOnError: false,
    logger: false,
  });

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 10_485_760, files: 1 } });
  await app.register(helmet);
  await app.register(cors, {
    credentials: true,
    origin: resolvedConfig.WEB_ORIGIN,
  });

  app.getHttpAdapter().getInstance().addHook('onRequest', createRateLimitHook());

  return app;
}
