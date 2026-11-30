import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CollectionsService } from '../src/collections/collections.service.js';
import { CollectionCompletionWorkerService } from '../src/jobs/collection-completion-worker.service.js';
import type { PgBossService } from '../src/jobs/pg-boss.service.js';
import { createTestConfig } from './test-config.js';

test('collection completion worker schedules the idempotent job daily at 00:00 UTC', async () => {
  let scheduledName: string | undefined;
  let cron: string | undefined;
  let timezone: string | undefined;
  let worker: (() => Promise<void>) | undefined;
  const boss = {
    createQueue: async () => undefined,
    schedule: async (name: string, schedule: string, _data: unknown, options: { tz?: string }) => {
      scheduledName = name;
      cron = schedule;
      timezone = options.tz;
    },
    work: async (_name: string, handler: () => Promise<void>) => {
      worker = handler;
    },
  };
  const pgBoss = {
    start: async () => undefined,
    getClient: () => boss,
  } as unknown as PgBossService;
  let completionRuns = 0;
  const collections = {
    completeExpiredCollections: async () => {
      completionRuns += 1;
      return 3;
    },
  } as CollectionsService;

  const service = new CollectionCompletionWorkerService(
    collections,
    pgBoss,
    createTestConfig('postgresql://example.invalid/pay_tracker'),
  );
  await service.onModuleInit();

  assert.equal(scheduledName, 'collection-auto-completion');
  assert.equal(cron, '0 0 * * *');
  assert.equal(timezone, 'UTC');
  assert.ok(worker);
  await worker();
  assert.equal(completionRuns, 1);
});
