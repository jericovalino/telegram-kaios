import type { Config } from '../config.js';
import type { TelegramGateway } from './gateway.js';

/**
 * Creates the real MTProto gateway. Split into a dynamic import so the mock
 * mode never loads (or requires installing) the MTProto stack.
 * Implemented in Phase 4 with @mtcute/node.
 */
export async function createGateway(_config: Config): Promise<TelegramGateway> {
  const { MtcuteTelegramGateway } = await import('./mtcute.js');
  return new MtcuteTelegramGateway(_config);
}
