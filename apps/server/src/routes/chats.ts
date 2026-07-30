import type { FastifyInstance } from 'fastify';
import {
  MAX_MESSAGE_LENGTH,
  type ChatsResponse,
  type MessagesResponse,
  type SendMessageBody,
  type SendMessageResponse
} from '@kaios-telegram/shared';
import { AppError } from '../app.js';
import type { AppContext } from '../context.js';
import { requireAuth } from './middleware.js';

const DEFAULT_PAGE = 20;
const MAX_PAGE = 50;

export function registerChatRoutes(app: FastifyInstance, ctx: AppContext): void {
  const auth = { preHandler: requireAuth(ctx) };

  app.get('/chats', auth, async (req): Promise<ChatsResponse> => {
    const chats = await ctx.gateway.getChats(req.telegramSession);
    return { chats };
  });

  app.get<{ Params: { chatId: string }; Querystring: { limit?: string; beforeId?: string } }>(
    '/chats/:chatId/messages',
    auth,
    async (req): Promise<MessagesResponse> => {
      const limit = Math.min(MAX_PAGE, Math.max(1, Number(req.query.limit) || DEFAULT_PAGE));
      const beforeId = req.query.beforeId ? String(req.query.beforeId) : undefined;
      return ctx.gateway.getMessages(req.telegramSession, req.params.chatId, limit, beforeId);
    }
  );

  app.get<{ Params: { chatId: string; messageId: string } }>(
    '/chats/:chatId/messages/:messageId/media',
    auth,
    async (req, reply) => {
      const { data, mimeType } = await ctx.gateway.getMediaPreview(
        req.telegramSession,
        req.params.chatId,
        req.params.messageId
      );
      // Previews are immutable per message id; let the phone cache them.
      reply.header('Cache-Control', 'private, max-age=86400');
      reply.type(mimeType);
      return reply.send(Buffer.from(data));
    }
  );

  app.post<{ Params: { chatId: string }; Body: SendMessageBody }>(
    '/chats/:chatId/messages',
    auth,
    async (req): Promise<SendMessageResponse> => {
      const text = String(req.body?.text || '').trim();
      if (text.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'Message must not be empty.');
      }
      if (text.length > MAX_MESSAGE_LENGTH) {
        throw new AppError('VALIDATION_ERROR', 'Message is too long.');
      }
      const message = await ctx.gateway.sendMessage(req.telegramSession, req.params.chatId, text);
      return { message };
    }
  );
}
