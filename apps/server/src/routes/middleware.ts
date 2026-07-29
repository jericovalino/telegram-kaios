import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../app.js';
import type { AppContext } from '../context.js';
import { decryptSecret, hashToken } from '../crypto.js';
import * as store from '../db.js';

/**
 * Bearer-token auth. On success decorates the request with:
 *   req.userId          — local user id
 *   req.telegramSession — decrypted MTProto session string
 */
export function requireAuth(ctx: AppContext) {
  return async function (req: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) {
      throw new AppError('AUTH_REQUIRED', 'Authentication is required.', 401);
    }
    const token = header.slice('Bearer '.length).trim();
    const session = store.findLiveSession(ctx.db, hashToken(token));
    if (!session) {
      throw new AppError('AUTH_REQUIRED', 'Session expired. Log in again.', 401);
    }
    const encrypted = store.getTelegramSession(ctx.db, session.user_id);
    if (!encrypted) {
      store.deleteSession(ctx.db, hashToken(token));
      throw new AppError('AUTH_REQUIRED', 'Session is no longer valid.', 401);
    }
    const secret = ctx.config.sessionSecret || 'dev-only-insecure-secret-for-mock-mode';
    req.userId = session.user_id;
    try {
      req.telegramSession = decryptSecret(encrypted, secret);
    } catch {
      // Secret changed or data corrupt — force re-login.
      store.deleteSession(ctx.db, hashToken(token));
      throw new AppError('AUTH_REQUIRED', 'Session is no longer valid.', 401);
    }
  };
}
