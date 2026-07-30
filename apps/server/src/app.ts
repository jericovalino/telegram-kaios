import Fastify, { FastifyError, FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import {
  ALLOWED_MEDIA_MIME_TYPES,
  MAX_MEDIA_BYTES,
  type ApiError,
  type ApiErrorCode
} from '@kaios-telegram/shared';
import { Config } from './config.js';
import type { AppContext } from './context.js';
import { openDb } from './db.js';
import type { TelegramGateway } from './telegram/gateway.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChatRoutes } from './routes/chats.js';

export class AppError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly statusCode: number = 400,
    public readonly retryAfter?: number
  ) {
    super(message);
  }

  toBody(): ApiError {
    const body: ApiError = { error: { code: this.code, message: this.message } };
    if (this.retryAfter !== undefined) body.error.retryAfter = this.retryAfter;
    return body;
  }
}

export interface BuildAppOptions {
  gateway: TelegramGateway;
  /** Override for tests; defaults to config.databaseUrl. */
  databaseUrl?: string;
  logger?: boolean;
}

export async function buildApp(config: Config, opts: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: 'info',
            // Never log request bodies: they can contain codes and passwords.
            serializers: {
              req(req) {
                return { method: req.method, url: req.url };
              }
            }
          }
  });

  const ctx: AppContext = {
    config,
    db: openDb(opts.databaseUrl ?? config.databaseUrl),
    gateway: opts.gateway,
    pendingLogins: new Map()
  };

  app.addHook('onClose', async () => {
    ctx.db.close();
  });

  // The KaiOS app runs from an app:// origin (or a dev server) — allow any origin;
  // auth is bearer-token based, no cookies involved.
  await app.register(cors, { origin: true });

  // Photo uploads arrive as a raw binary body (the KaiOS client cannot do
  // multipart cheaply). Only these image types are parseable; anything else
  // gets Fastify's 415, mapped below.
  app.addContentTypeParser(
    [...ALLOWED_MEDIA_MIME_TYPES],
    { parseAs: 'buffer', bodyLimit: MAX_MEDIA_BYTES },
    (_req, body, done) => done(null, body)
  );

  // Global ceiling per IP; auth routes carry much tighter per-route limits.
  // 429s surface through setErrorHandler below.
  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute'
  });

  app.setErrorHandler((err: FastifyError | AppError, _req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send(err.toBody());
    }
    if ('statusCode' in err && err.statusCode === 413) {
      return reply.status(413).send({
        error: { code: 'MEDIA_TOO_LARGE', message: 'File is too large.' }
      } satisfies ApiError);
    }
    if ('statusCode' in err && err.statusCode === 415) {
      return reply.status(415).send({
        error: { code: 'VALIDATION_ERROR', message: 'Unsupported file type.' }
      } satisfies ApiError);
    }
    if ('statusCode' in err && err.statusCode === 429) {
      const retryAfter = Number(reply.getHeader('retry-after')) || 60;
      return reply.status(429).send({
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down.', retryAfter }
      } satisfies ApiError);
    }
    if ('validation' in err && err.validation) {
      return reply.status(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid request.' }
      } satisfies ApiError);
    }
    app.log.error({ err: { message: err.message, name: err.name } }, 'unhandled error');
    return reply.status(500).send({
      error: { code: 'UNKNOWN_ERROR', message: 'Something went wrong.' }
    } satisfies ApiError);
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({
      error: { code: 'UNKNOWN_ERROR', message: 'Not found.' }
    } satisfies ApiError);
  });

  app.get('/health', async () => ({ ok: true, mockTelegram: config.mockTelegram }));

  registerAuthRoutes(app, ctx);
  registerChatRoutes(app, ctx);

  return app;
}
