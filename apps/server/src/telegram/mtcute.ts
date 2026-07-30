import { createHash, randomUUID } from 'node:crypto';
import { InputMedia, TelegramClient, tl } from '@mtcute/node';
import { MemoryStorage, MtPeerNotFoundError } from '@mtcute/core';
import { WebSocketTransport } from '@mtcute/web';
import type { Chat, Message, Thumbnail, User } from '@mtcute/node';
import type {
  ChatDto,
  ContactDto,
  MessageDto,
  MessageMediaDto,
  MessageMediaKind,
  TelegramUserDto
} from '@kaios-telegram/shared';
import { AppError } from '../app.js';
import type { Config } from '../config.js';
import type { CodeResult, QrPollResult, TelegramGateway } from './gateway.js';

const LOGIN_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_CLIENTS = 8;
const DIALOG_LIMIT = 40;

interface PendingLogin {
  client: TelegramClient;
  phone: string;
  phoneCodeHash: string;
  /** Set when sendCode reported the account as already authorized. */
  alreadyAuthorized?: User;
  expiresAt: number;
}

interface CachedClient {
  client: TelegramClient;
  lastUsed: number;
}

/**
 * State of an in-flight QR login. signInQr() is one long-lived call driven by
 * callbacks; this struct bridges it to the HTTP poll/submit endpoints.
 */
interface PendingQr {
  client: TelegramClient;
  abort: AbortController;
  /** Latest tg://login URL (Telegram rotates it every ~30s). */
  url: string;
  /** Set once mtcute asks for the 2FA password. */
  needsPassword: boolean;
  /** Resolves mtcute's password() callback with the user-submitted password. */
  passwordResolve: ((password: string) => void) | null;
  /** The HTTP request currently waiting to hear whether its password was right. */
  verdict: { resolve: (r: CodeResult) => void; reject: (e: Error) => void } | null;
  /** Terminal outcomes of the signInQr promise. */
  done: CodeResult | null;
  failed: Error | null;
  expiresAt: number;
}

/**
 * Real Telegram gateway backed by @mtcute/node (0.31.x).
 *
 * Session strings live in OUR database (encrypted); mtcute itself runs on
 * in-memory storage, seeded via importSession per client. Clients are cached
 * per session (LRU, max 8) so repeated requests reuse a live connection.
 */
export class MtcuteTelegramGateway implements TelegramGateway {
  private pending = new Map<string, PendingLogin>();
  private qrPending = new Map<string, PendingQr>();
  private clients = new Map<string, CachedClient>();

  constructor(private config: Config) {}

  private newClient(): TelegramClient {
    return new TelegramClient({
      apiId: this.config.telegramApiId,
      apiHash: this.config.telegramApiHash,
      storage: new MemoryStorage(),
      // WSS rides on regular TLS:443, so DPI firewalls that reset raw MTProto
      // TCP connections (symptom: ECONNRESET loops on login) let it through.
      ...(this.config.telegramWsTransport ? { transport: new WebSocketTransport() } : {})
    });
  }

  // ---------- Login handshake ----------

  async startLogin(
    phoneNumber: string
  ): Promise<{ loginId: string; codeType?: string; codeLength?: number }> {
    const client = this.newClient();
    try {
      const sent = await client.sendCode({ phone: phoneNumber });
      const loginId = randomUUID();
      const pending: PendingLogin = {
        client,
        phone: phoneNumber,
        phoneCodeHash: '',
        expiresAt: Date.now() + LOGIN_TTL_MS
      };
      let codeType: string | undefined;
      let codeLength: number | undefined;
      if ('phoneCodeHash' in sent) {
        pending.phoneCodeHash = sent.phoneCodeHash;
        codeType = sent.type;
        codeLength = sent.length || undefined;
      } else {
        pending.alreadyAuthorized = sent as User;
      }
      this.pending.set(loginId, pending);
      return { loginId, codeType, codeLength };
    } catch (err) {
      await destroyQuietly(client);
      throw mapTelegramError(err);
    }
  }

  private getPending(loginId: string): PendingLogin {
    const p = this.pending.get(loginId);
    if (!p || p.expiresAt < Date.now()) {
      if (p) void this.cancelLogin(loginId);
      throw new AppError('CODE_EXPIRED', 'Login attempt expired. Start over.');
    }
    return p;
  }

  async resendCode(loginId: string): Promise<{ codeType?: string; codeLength?: number }> {
    const p = this.getPending(loginId);
    if (p.alreadyAuthorized || !p.phoneCodeHash) {
      throw new AppError('TELEGRAM_ERROR', 'Cannot resend the code for this login.');
    }
    try {
      const sent = await p.client.resendCode({
        phone: p.phone,
        phoneCodeHash: p.phoneCodeHash
      });
      p.phoneCodeHash = sent.phoneCodeHash;
      return { codeType: sent.type, codeLength: sent.length || undefined };
    } catch (err) {
      throw mapTelegramError(err);
    }
  }

  async submitCode(loginId: string, code: string): Promise<CodeResult> {
    const p = this.getPending(loginId);
    if (p.alreadyAuthorized) {
      return this.finishLogin(loginId, p, p.alreadyAuthorized);
    }
    try {
      const user = await p.client.signIn({
        phone: p.phone,
        phoneCodeHash: p.phoneCodeHash,
        phoneCode: code
      });
      return await this.finishLogin(loginId, p, user);
    } catch (err) {
      if (tl.RpcError.is(err, 'SESSION_PASSWORD_NEEDED')) {
        return { status: 'two_factor_required' };
      }
      throw mapTelegramError(err);
    }
  }

  async submitPassword(loginId: string, password: string): Promise<CodeResult> {
    // QR logins hand the password to the paused signInQr() call instead.
    const qr = this.qrPending.get(loginId);
    if (qr) return this.submitQrPassword(qr, password);

    const p = this.getPending(loginId);
    try {
      const user = await p.client.checkPassword(password);
      return await this.finishLogin(loginId, p, user);
    } catch (err) {
      throw mapTelegramError(err);
    }
  }

  // ---------- QR login ----------

  async startQrLogin(): Promise<{ loginId: string; url: string }> {
    const client = this.newClient();
    const abort = new AbortController();
    const loginId = randomUUID();

    const qr: PendingQr = {
      client,
      abort,
      url: '',
      needsPassword: false,
      passwordResolve: null,
      verdict: null,
      done: null,
      failed: null,
      expiresAt: Date.now() + LOGIN_TTL_MS
    };

    let onFirstUrl!: (url: string) => void;
    let onFirstError!: (err: Error) => void;
    const firstUrl = new Promise<string>((resolve, reject) => {
      onFirstUrl = resolve;
      onFirstError = reject;
    });

    client
      .signInQr({
        abortSignal: abort.signal,
        onUrlUpdated: (url) => {
          qr.url = url;
          onFirstUrl(url);
        },
        password: () => {
          qr.needsPassword = true;
          return new Promise<string>((resolve) => {
            qr.passwordResolve = resolve;
          });
        },
        invalidPasswordCallback: () => {
          const v = qr.verdict;
          qr.verdict = null;
          if (v) v.reject(new AppError('INVALID_PASSWORD', 'The password is wrong.'));
        }
      })
      .then(async (user) => {
        const sessionString = await client.exportSession();
        this.cacheClient(sessionKey(sessionString), client);
        qr.done = { status: 'authenticated', user: toUserDto(user, ''), sessionString };
        const v = qr.verdict;
        qr.verdict = null;
        if (v) v.resolve(qr.done);
      })
      .catch((err) => {
        qr.failed = mapTelegramError(err);
        onFirstError(qr.failed);
        const v = qr.verdict;
        qr.verdict = null;
        if (v) v.reject(qr.failed);
        void destroyQuietly(client);
      });

    await firstUrl;
    this.qrPending.set(loginId, qr);
    return { loginId, url: qr.url };
  }

  async getQrStatus(loginId: string): Promise<QrPollResult> {
    const qr = this.qrPending.get(loginId);
    if (!qr) {
      throw new AppError('CODE_EXPIRED', 'Login attempt expired. Start over.');
    }
    if (qr.failed) {
      this.qrPending.delete(loginId);
      throw qr.failed;
    }
    if (qr.done) {
      this.qrPending.delete(loginId);
      return qr.done;
    }
    if (qr.expiresAt < Date.now()) {
      this.qrPending.delete(loginId);
      qr.abort.abort();
      void destroyQuietly(qr.client);
      throw new AppError('CODE_EXPIRED', 'Login attempt expired. Start over.');
    }
    if (qr.needsPassword) {
      return { status: 'two_factor_required' };
    }
    return { status: 'pending', url: qr.url };
  }

  private submitQrPassword(qr: PendingQr, password: string): Promise<CodeResult> {
    if (qr.done) return Promise.resolve(qr.done);
    if (qr.failed) return Promise.reject(qr.failed);
    const resolvePassword = qr.passwordResolve;
    if (!resolvePassword || qr.verdict) {
      return Promise.reject(
        new AppError('TELEGRAM_ERROR', 'Not ready for a password right now.')
      );
    }
    qr.passwordResolve = null;
    const verdict = new Promise<CodeResult>((resolve, reject) => {
      qr.verdict = { resolve, reject };
      // Safety net: never leave the HTTP request hanging forever.
      setTimeout(() => {
        if (qr.verdict) {
          qr.verdict = null;
          reject(new AppError('TELEGRAM_ERROR', 'Telegram did not respond. Try again.', 502));
        }
      }, 30000).unref();
    });
    resolvePassword(password);
    return verdict;
  }

  private async finishLogin(loginId: string, p: PendingLogin, user: User): Promise<CodeResult> {
    this.pending.delete(loginId);
    const sessionString = await p.client.exportSession();
    // The freshly authorized client goes straight into the cache.
    this.cacheClient(sessionKey(sessionString), p.client);
    return { status: 'authenticated', user: toUserDto(user, p.phone), sessionString };
  }

  async cancelLogin(loginId: string): Promise<void> {
    const p = this.pending.get(loginId);
    this.pending.delete(loginId);
    if (p) await destroyQuietly(p.client);

    const qr = this.qrPending.get(loginId);
    this.qrPending.delete(loginId);
    if (qr) {
      qr.abort.abort();
      await destroyQuietly(qr.client);
    }
  }

  // ---------- Authenticated client pool ----------

  private cacheClient(key: string, client: TelegramClient): void {
    this.clients.set(key, { client, lastUsed: Date.now() });
    if (this.clients.size > MAX_CACHED_CLIENTS) {
      let oldestKey = '';
      let oldest = Infinity;
      for (const [k, v] of this.clients) {
        if (v.lastUsed < oldest) {
          oldest = v.lastUsed;
          oldestKey = k;
        }
      }
      const evicted = this.clients.get(oldestKey);
      this.clients.delete(oldestKey);
      if (evicted) void destroyQuietly(evicted.client);
    }
  }

  private async getClient(sessionString: string): Promise<TelegramClient> {
    const key = sessionKey(sessionString);
    const cached = this.clients.get(key);
    if (cached) {
      cached.lastUsed = Date.now();
      return cached.client;
    }
    const client = this.newClient();
    try {
      await client.importSession(sessionString);
      this.cacheClient(key, client);
      return client;
    } catch (err) {
      await destroyQuietly(client);
      throw mapTelegramError(err);
    }
  }

  /**
   * mtcute resolves numeric peer IDs from its local storage. With in-memory
   * storage, a fresh client knows no peers — warming the dialog list and the
   * contact list fixes that, so retry once after a MtPeerNotFoundError.
   * (Contacts matter for brand-new conversations: a contact with no dialog
   * yet never appears in iterDialogs.)
   */
  private async withPeerRetry<T>(client: TelegramClient, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof MtPeerNotFoundError)) throw mapTelegramError(err);
      try {
        for await (const dialog of client.iterDialogs({ limit: DIALOG_LIMIT })) {
          void dialog; // iterating populates the peer cache
        }
        await client.getContacts();
        return await fn();
      } catch (retryErr) {
        throw mapTelegramError(retryErr);
      }
    }
  }

  // ---------- Data operations ----------

  async getChats(sessionString: string): Promise<ChatDto[]> {
    const client = await this.getClient(sessionString);
    try {
      const chats: ChatDto[] = [];
      for await (const dialog of client.iterDialogs({ limit: DIALOG_LIMIT })) {
        const peer = dialog.peer;
        // MVP scope: skip broadcast channels.
        if (peer.type === 'chat' && (peer as Chat).chatType === 'channel') continue;
        const last = dialog.lastMessage as Message | null;
        chats.push({
          id: String(peer.id),
          title: peer.displayName || 'Unknown',
          lastMessage: last ? previewText(last) : '',
          timestamp: last ? last.date.toISOString() : '',
          unreadCount: dialog.unreadCount || 0
        });
      }
      return chats;
    } catch (err) {
      throw mapTelegramError(err);
    }
  }

  async getContacts(sessionString: string): Promise<ContactDto[]> {
    const client = await this.getClient(sessionString);
    try {
      const users = await client.getContacts();
      return users
        .map((u) => toUserDto(u, ''))
        .sort((a, b) =>
          (a.firstName + ' ' + a.lastName).localeCompare(b.firstName + ' ' + b.lastName)
        );
    } catch (err) {
      throw mapTelegramError(err);
    }
  }

  async getMessages(
    sessionString: string,
    chatId: string,
    limit: number,
    beforeId?: string
  ): Promise<{ messages: MessageDto[]; nextBeforeId: string }> {
    const client = await this.getClient(sessionString);
    const peer = parseChatId(chatId);
    const history = await this.withPeerRetry(client, () =>
      client.getHistory(peer, {
        limit,
        offset: beforeId ? { id: Number(beforeId), date: 0 } : undefined
      })
    );
    // getHistory returns newest-first; the client renders chronologically.
    const messages = history.map(toMessageDto).reverse();
    const nextBeforeId = history.length === limit ? String(history[history.length - 1].id) : '';
    return { messages, nextBeforeId };
  }

  async sendMessage(sessionString: string, chatId: string, text: string): Promise<MessageDto> {
    const client = await this.getClient(sessionString);
    const peer = parseChatId(chatId);
    const sent = await this.withPeerRetry(client, () => client.sendText(peer, text));
    return toMessageDto(sent);
  }

  async sendMedia(
    sessionString: string,
    chatId: string,
    data: Uint8Array,
    mimeType: string,
    caption: string
  ): Promise<MessageDto> {
    const client = await this.getClient(sessionString);
    const peer = parseChatId(chatId);
    const media = InputMedia.photo(data, {
      fileMime: mimeType,
      caption: caption || undefined
    });
    const sent = await this.withPeerRetry(client, () => client.sendMedia(peer, media));
    return toMessageDto(sent);
  }

  async getMediaPreview(
    sessionString: string,
    chatId: string,
    messageId: string
  ): Promise<{ data: Uint8Array; mimeType: string }> {
    const client = await this.getClient(sessionString);
    const peer = parseChatId(chatId);
    const msgId = Number(messageId);
    if (!Number.isFinite(msgId)) {
      throw new AppError('MEDIA_NOT_FOUND', 'No preview for this message.', 404);
    }
    const [msg] = await this.withPeerRetry(client, () => client.getMessages(peer, [msgId]));
    const thumb = msg ? pickPreviewThumbnail(msg.media) : null;
    if (!thumb) {
      throw new AppError('MEDIA_NOT_FOUND', 'No preview for this message.', 404);
    }
    try {
      const data = await client.downloadAsBuffer(thumb);
      // Telegram photo/video thumbnails are always JPEG.
      return { data, mimeType: 'image/jpeg' };
    } catch (err) {
      throw mapTelegramError(err);
    }
  }

  async logout(sessionString: string): Promise<void> {
    const key = sessionKey(sessionString);
    try {
      const client = await this.getClient(sessionString);
      await client.logOut();
    } catch {
      // Best effort — the local session is dropped regardless.
    } finally {
      const cached = this.clients.get(key);
      this.clients.delete(key);
      if (cached) await destroyQuietly(cached.client);
    }
  }
}

// ---------- Helpers ----------

function sessionKey(sessionString: string): string {
  return createHash('sha256').update(sessionString).digest('hex');
}

function parseChatId(chatId: string): number {
  const n = Number(chatId);
  if (!Number.isFinite(n)) {
    throw new AppError('CHAT_NOT_FOUND', 'Chat not found.', 404);
  }
  return n;
}

function toUserDto(user: User, fallbackPhone: string): TelegramUserDto {
  return {
    id: String(user.id),
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    username: user.username || '',
    phoneNumber: user.phoneNumber || fallbackPhone
  };
}

function toMessageDto(msg: Message): MessageDto {
  const sender = msg.sender as { id: number; displayName?: string } | null;
  const dto: MessageDto = {
    id: String(msg.id),
    senderId: sender ? String(sender.id) : '',
    senderName: msg.isOutgoing ? 'Me' : (sender && sender.displayName) || '',
    text: msg.text || '',
    timestamp: msg.date.toISOString(),
    isOutgoing: msg.isOutgoing
  };
  const media = toMediaDto(msg.media);
  if (media) dto.media = media;
  return dto;
}

function mediaKind(media: NonNullable<Message['media']>): MessageMediaKind {
  switch (media.type) {
    case 'photo':
      return 'photo';
    case 'video':
      return 'video';
    case 'sticker':
      return 'sticker';
    case 'voice':
      return 'voice';
    case 'audio':
      return 'audio';
    case 'document':
      return 'file';
    case 'location':
    case 'live_location':
      return 'location';
    case 'contact':
      return 'contact';
    default:
      return 'other';
  }
}

function toMediaDto(media: Message['media']): MessageMediaDto | undefined {
  // Web page embeds are link previews, not attachments the user sent.
  if (!media || media.type === 'webpage') return undefined;
  const doc = media as { fileName?: string | null; fileSize?: number };
  return {
    kind: mediaKind(media),
    fileName: doc.fileName || '',
    fileSize: typeof doc.fileSize === 'number' ? doc.fileSize : 0,
    hasPreview: pickPreviewThumbnail(media) !== null
  };
}

/**
 * The JPEG thumbnail we serve as the preview. Only photos and videos: their
 * thumbnails are guaranteed JPEG, while sticker/document thumbs can be WEBP,
 * which KaiOS 2.5 (Gecko 48) cannot decode. 320px box fits the 240px screen.
 */
function pickPreviewThumbnail(media: Message['media']): Thumbnail | null {
  if (!media || (media.type !== 'photo' && media.type !== 'video')) return null;
  return (
    media.getThumbnail('m') ||
    media.getThumbnail('x') ||
    media.getThumbnail('s') ||
    media.getThumbnail('y') ||
    null
  );
}

function previewText(msg: Message): string {
  if (msg.text) return msg.text.slice(0, 100);
  const media = toMediaDto(msg.media);
  if (!media) return '[media]';
  const labels: Record<MessageMediaKind, string> = {
    photo: '[Photo]',
    video: '[Video]',
    sticker: '[Sticker]',
    voice: '[Voice message]',
    audio: '[Audio]',
    file: '[File]',
    location: '[Location]',
    contact: '[Contact]',
    other: '[Media]'
  };
  return labels[media.kind];
}

async function destroyQuietly(client: TelegramClient): Promise<void> {
  try {
    await client.destroy();
  } catch {
    // Already closed / never connected.
  }
}

function mapTelegramError(err: unknown): Error {
  if (err instanceof AppError) return err;

  if (tl.RpcError.is(err)) {
    const text = err.text;
    if (text.startsWith('FLOOD_WAIT')) {
      const seconds = Number((err as unknown as { seconds?: number }).seconds) || 60;
      return new AppError('RATE_LIMITED', 'Too many attempts. Try again later.', 429, seconds);
    }
    switch (text) {
      case 'PHONE_NUMBER_INVALID':
      case 'PHONE_NUMBER_BANNED':
        return new AppError('INVALID_PHONE', 'This phone number cannot be used.');
      case 'PHONE_CODE_INVALID':
      case 'PHONE_CODE_EMPTY':
        return new AppError('INVALID_CODE', 'The verification code is wrong.');
      case 'PHONE_CODE_EXPIRED':
        return new AppError('CODE_EXPIRED', 'The code expired. Start over.');
      case 'PASSWORD_HASH_INVALID':
        return new AppError('INVALID_PASSWORD', 'The password is wrong.');
      case 'AUTH_KEY_UNREGISTERED':
      case 'SESSION_REVOKED':
      case 'SESSION_EXPIRED':
      case 'USER_DEACTIVATED':
        return new AppError('AUTH_REQUIRED', 'Telegram session is no longer valid.', 401);
      default:
        return new AppError('TELEGRAM_ERROR', 'Telegram error. Try again.', 502);
    }
  }

  if (err instanceof MtPeerNotFoundError) {
    return new AppError('CHAT_NOT_FOUND', 'Chat not found.', 404);
  }

  return new AppError('TELEGRAM_ERROR', 'Could not reach Telegram. Try again.', 502);
}
