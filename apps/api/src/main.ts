import 'dotenv/config';

import { createApiApp } from './app.js';
import { loadConfig } from './config/app-config.js';

try {
  const config = loadConfig();
  const app = await createApiApp(config);

  await app.listen({
    host: config.HOST,
    port: config.PORT,
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'api startup failed', error: message, timestamp: new Date().toISOString() })}\n`,
  );
  process.exitCode = 1;
}
