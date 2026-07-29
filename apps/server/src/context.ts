import type { Config } from './config.js';
import type { Db } from './db.js';
import type { TelegramGateway } from './telegram/gateway.js';

/** Dependencies shared by all routes. */
export interface AppContext {
  config: Config;
  db: Db;
  gateway: TelegramGateway;
  /**
   * Pending login attempts: opaque client-facing loginToken -> gateway loginId.
   * In-memory on purpose: a login handshake is short-lived and restarting the
   * server just means the user starts the login again.
   */
  pendingLogins: Map<string, { loginId: string; expiresAt: number }>;
}

declare module 'fastify' {
  interface FastifyRequest {
    userId: number;
    telegramSession: string;
  }
}
