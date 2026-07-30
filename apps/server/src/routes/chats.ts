import type { FastifyInstance } from 'fastify';
import {
  MAX_CAPTION_LENGTH,
  MAX_MEDIA_BYTES,
  MAX_MESSAGE_LENGTH,
  type ChatsResponse,
  type ContactsResponse,
  type MessagesResponse,
  type SendMediaResponse,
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

  // A contact's id is also the chat id of the private conversation with
  // them, so "new chat from contact" is just GET here + the chat routes.
  app.get('/contacts', auth, async (req): Promise<ContactsResponse> => {
    const contacts = await ctx.gateway.getContacts(req.telegramSession);
    return { contacts };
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

  // Body is the raw image bytes; the content-type parser (app.ts) only
  // accepts the allowed image MIME types and enforces the size cap.
  // The caption travels URL-encoded in the X-Caption header — not in the
  // query string, which would leak message content into request logs.
  app.post<{ Params: { chatId: string } }>(
    '/chats/:chatId/media',
    { ...auth, bodyLimit: MAX_MEDIA_BYTES },
    async (req): Promise<SendMediaResponse> => {
      const data = req.body as Buffer;
      if (!Buffer.isBuffer(data) || data.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'File must not be empty.');
      }
      let caption: string;
      try {
        caption = decodeURIComponent(String(req.headers['x-caption'] || '')).trim();
      } catch {
        throw new AppError('VALIDATION_ERROR', 'Malformed caption.');
      }
      if (caption.length > MAX_CAPTION_LENGTH) {
        throw new AppError('VALIDATION_ERROR', 'Caption is too long.');
      }
      const mimeType = String(req.headers['content-type'] || '').split(';')[0];
      const message = await ctx.gateway.sendMedia(
        req.telegramSession,
        req.params.chatId,
        data,
        mimeType,
        caption
      );
      return { message };
    }
  );
}
