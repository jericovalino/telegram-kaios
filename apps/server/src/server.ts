import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { MockTelegramGateway } from './telegram/mock.js';
import { createGateway } from './telegram/index.js';

const config = loadConfig();
const gateway = config.mockTelegram ? new MockTelegramGateway() : await createGateway(config);
const app = await buildApp(config, { gateway });

if (config.mockTelegram) {
  app.log.warn(
    'TELEGRAM_API_ID / TELEGRAM_API_HASH not set — running with the MOCK Telegram layer. ' +
      'Mock login: any phone, code 12345; phones ending in 2 need password "hunter2".'
  );
}

try {
  await app.listen({ port: config.port, host: config.host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
