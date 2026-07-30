import { randomUUID } from 'node:crypto';
import type {
  ChatDto,
  ContactDto,
  MessageDto,
  MessageMediaDto,
  TelegramUserDto
} from '@kaios-telegram/shared';
import { AppError } from '../app.js';
import type { CodeResult, QrPollResult, TelegramGateway } from './gateway.js';

/**
 * Fake Telegram used when no API credentials are configured.
 * Rules (documented in README):
 *  - any phone number is accepted; the code is always 12345
 *  - phones ending in "2" require 2FA; the password is "hunter2"
 *  - a small set of canned chats/messages; sends are echoed back
 */

const MOCK_CODE = '12345';
const MOCK_PASSWORD = 'hunter2';
const LOGIN_TTL_MS = 10 * 60 * 1000;

/** 96x72 striped PNG served as the preview for every mock photo/video. */
const MOCK_PREVIEW_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABICAIAAACGBWc0AAABiklEQVR4nO3ZuxHCUAxEUVVDjVRCEVRC' +
    'ERRDQsQwfnofSbuSZhyvrRP6yv31vnhuj+fmw74v1y9gOcNuXwUEfoPpvhYI+QbT/Qkg5DPs9qeBAG8w' +
    '3V8BQrvBdH8RCO0Mu30ZruDfYLovmhXwG0z3RT+EfIbdvkytYN5guv8L1EZjoGZSAbXRGKiNxkDNpAKq' +
    'bKQFKms0AVSTaRqomtEKUCmjRaA6TFtAFYx2gdIbic+H8jKJ21eSGonnVzIa/flp30wDoDYaA7XRGKiZ' +
    'vkDhP1zAjVRdrLLRRBeryTTXxQoaTXexakaLXawO03oXK2K01cUqGB3oYrmZznSxxEbHulhWo8NdLB/T' +
    '+S6WzMiki2UyMuxiOZhsu1gCI/Muxm7k1MV4mfy6GKmRaxdjNAroYlxMMV2MyCisi7EYBXcxfKb4LgZu' +
    'BNHFkI2AuhgmE1YXAzSC62JoRqBdDIcJt4uBGEF3MQQjgi4Wy8TRxQKNaLpYlBFZF/Nn4utizkaUXczT' +
    'iLiL+TBxdzEHow+mcSQu1xLOKwAAAABJRU5ErkJggg==',
  'base64'
);

/** Contact ids double as chat ids. 101/102 match seeded chats; Bob and
 * Carol have no dialog yet — messaging them creates one (see ensureChat). */
const MOCK_CONTACTS: ContactDto[] = [
  { id: '101', firstName: 'John', lastName: '', username: 'john', phoneNumber: '+14155550111' },
  { id: '102', firstName: 'Alice', lastName: '', username: 'alice', phoneNumber: '+14155550112' },
  { id: '104', firstName: 'Bob', lastName: 'Ross', username: 'bob_paints', phoneNumber: '+14155550113' },
  { id: '105', firstName: 'Carol', lastName: 'Danvers', username: '', phoneNumber: '+14155550114' }
];

interface PendingLogin {
  phoneNumber: string;
  codeVerified: boolean;
  needsPassword: boolean;
  expiresAt: number;
}

interface MockChatData {
  chat: ChatDto;
  messages: MessageDto[];
}

function seedChats(): MockChatData[] {
  const now = Date.now();
  const iso = (minsAgo: number) => new Date(now - minsAgo * 60 * 1000).toISOString();
  const photo: MessageMediaDto = { kind: 'photo', fileName: '', fileSize: 0, hasPreview: true };
  const file = (fileName: string, fileSize: number): MessageMediaDto => ({
    kind: 'file',
    fileName,
    fileSize,
    hasPreview: false
  });
  const mk = (
    id: string,
    title: string,
    texts: Array<[string, boolean, number, MessageMediaDto?]>
  ): MockChatData => {
    const messages = texts.map(([text, isOutgoing, minsAgo, media], i) => {
      const msg: MessageDto = {
        id: String((i + 1) * 10),
        senderId: isOutgoing ? '0' : id,
        senderName: isOutgoing ? 'Me' : title,
        text,
        timestamp: iso(minsAgo),
        isOutgoing
      };
      if (media) msg.media = media;
      return msg;
    });
    const last = messages[messages.length - 1];
    return {
      chat: {
        id,
        title,
        lastMessage: last.text || (last.media ? '[' + last.media.kind + ']' : ''),
        timestamp: last.timestamp,
        unreadCount: id === '101' ? 2 : 0
      },
      messages
    };
  };

  return [
    mk('101', 'John', [
      ['Hey, are you free?', false, 200],
      ['Yes, what is up?', true, 190],
      ['Want to grab lunch tomorrow?', false, 30],
      ['Check out this place', false, 29, photo],
      ['There is a new place downtown', false, 28]
    ]),
    mk('102', 'Alice', [
      ['Did you get the documents?', true, 400],
      ['', false, 360, file('contract-final.pdf', 245760)],
      ['Yes, all good. See you tomorrow', false, 350]
    ]),
    mk('103', 'Work Group', [
      ['Standup moved to 10am', false, 700],
      ['Noted, thanks', true, 690],
      ['', false, 130, photo],
      ['Meeting at 3 PM', false, 120]
    ])
  ];
}

export class MockTelegramGateway implements TelegramGateway {
  private pending = new Map<string, PendingLogin>();
  /** QR logins "succeed" after a few polls to let the UI show the QR. */
  private qrPending = new Map<string, { polls: number; expiresAt: number }>();
  /** Keyed by mock session string, one dataset per logged-in account. */
  private accounts = new Map<string, MockChatData[]>();
  /** Uploaded photo bytes, keyed by `${sessionString}:${messageId}`, so the
   * preview endpoint can serve back exactly what was sent. */
  private uploads = new Map<string, { data: Uint8Array; mimeType: string }>();
  private msgCounter = 1000;

  async startLogin(
    phoneNumber: string
  ): Promise<{ loginId: string; codeType?: string; codeLength?: number }> {
    const loginId = randomUUID();
    this.pending.set(loginId, {
      phoneNumber,
      codeVerified: false,
      needsPassword: phoneNumber.replace(/[^0-9]/g, '').endsWith('2'),
      expiresAt: Date.now() + LOGIN_TTL_MS
    });
    return { loginId, codeType: 'app', codeLength: 5 };
  }

  private getPending(loginId: string): PendingLogin {
    const p = this.pending.get(loginId);
    if (!p || p.expiresAt < Date.now()) {
      this.pending.delete(loginId);
      throw new AppError('CODE_EXPIRED', 'Login attempt expired. Start over.', 400);
    }
    return p;
  }

  async resendCode(loginId: string): Promise<{ codeType?: string; codeLength?: number }> {
    this.getPending(loginId);
    return { codeType: 'sms', codeLength: 5 };
  }

  async submitCode(loginId: string, code: string): Promise<CodeResult> {
    const p = this.getPending(loginId);
    if (code !== MOCK_CODE) {
      throw new AppError('INVALID_CODE', 'The verification code is wrong.', 400);
    }
    p.codeVerified = true;
    if (p.needsPassword) {
      return { status: 'two_factor_required' };
    }
    return this.finish(loginId, p);
  }

  async submitPassword(loginId: string, password: string): Promise<CodeResult> {
    const p = this.getPending(loginId);
    if (!p.codeVerified) {
      throw new AppError('INVALID_CODE', 'Verify the code first.', 400);
    }
    if (password !== MOCK_PASSWORD) {
      throw new AppError('INVALID_PASSWORD', 'The password is wrong.', 400);
    }
    return this.finish(loginId, p);
  }

  private finish(loginId: string, p: PendingLogin): CodeResult {
    this.pending.delete(loginId);
    const digits = p.phoneNumber.replace(/[^0-9]/g, '');
    const user: TelegramUserDto = {
      id: 'mock-' + digits,
      firstName: 'Mock',
      lastName: 'User',
      username: 'mock_' + digits.slice(-4),
      phoneNumber: p.phoneNumber
    };
    const sessionString = 'mock-session-' + digits;
    if (!this.accounts.has(sessionString)) {
      this.accounts.set(sessionString, seedChats());
    }
    return { status: 'authenticated', user, sessionString };
  }

  async cancelLogin(loginId: string): Promise<void> {
    this.pending.delete(loginId);
    this.qrPending.delete(loginId);
  }

  async startQrLogin(): Promise<{ loginId: string; url: string }> {
    const loginId = randomUUID();
    this.qrPending.set(loginId, { polls: 0, expiresAt: Date.now() + LOGIN_TTL_MS });
    return { loginId, url: 'tg://login?token=mock-' + loginId };
  }

  async getQrStatus(loginId: string): Promise<QrPollResult> {
    const qr = this.qrPending.get(loginId);
    if (!qr || qr.expiresAt < Date.now()) {
      this.qrPending.delete(loginId);
      throw new AppError('CODE_EXPIRED', 'Login attempt expired. Start over.');
    }
    qr.polls++;
    if (qr.polls < 3) {
      return { status: 'pending', url: 'tg://login?token=mock-' + loginId };
    }
    this.qrPending.delete(loginId);
    return this.finish(loginId, {
      phoneNumber: '+19999999999',
      codeVerified: true,
      needsPassword: false,
      expiresAt: Date.now() + LOGIN_TTL_MS
    });
  }

  private account(sessionString: string): MockChatData[] {
    let data = this.accounts.get(sessionString);
    if (!data) {
      // Server restarted since login — reseed rather than failing.
      data = seedChats();
      this.accounts.set(sessionString, data);
    }
    return data;
  }

  /** Finds a chat, lazily creating an empty one for a known contact —
   * mirrors real Telegram, where the first send creates the dialog. */
  private ensureChat(sessionString: string, chatId: string): MockChatData {
    const account = this.account(sessionString);
    const existing = account.find((c) => c.chat.id === chatId);
    if (existing) return existing;
    const contact = MOCK_CONTACTS.find((c) => c.id === chatId);
    if (!contact) {
      throw new AppError('CHAT_NOT_FOUND', 'Chat not found.', 404);
    }
    const data: MockChatData = {
      chat: {
        id: contact.id,
        title: (contact.firstName + ' ' + contact.lastName).trim(),
        lastMessage: '',
        timestamp: '',
        unreadCount: 0
      },
      messages: []
    };
    account.push(data);
    return data;
  }

  async getChats(sessionString: string): Promise<ChatDto[]> {
    return this.account(sessionString)
      .filter((c) => c.messages.length > 0)
      .map((c) => c.chat)
      .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  }

  async getContacts(_sessionString: string): Promise<ContactDto[]> {
    return MOCK_CONTACTS;
  }

  async getMessages(
    sessionString: string,
    chatId: string,
    limit: number,
    beforeId?: string
  ): Promise<{ messages: MessageDto[]; nextBeforeId: string }> {
    const data = this.ensureChat(sessionString, chatId);
    let msgs = data.messages;
    if (beforeId) {
      const idx = msgs.findIndex((m) => m.id === beforeId);
      msgs = idx > 0 ? msgs.slice(0, idx) : [];
    }
    const page = msgs.slice(-limit);
    const hasMore = msgs.length > page.length && page.length > 0;
    return { messages: page, nextBeforeId: hasMore ? page[0].id : '' };
  }

  async sendMessage(sessionString: string, chatId: string, text: string): Promise<MessageDto> {
    const data = this.ensureChat(sessionString, chatId);
    const message: MessageDto = {
      id: String(++this.msgCounter),
      senderId: '0',
      senderName: 'Me',
      text,
      timestamp: new Date().toISOString(),
      isOutgoing: true
    };
    data.messages.push(message);
    data.chat.lastMessage = text;
    data.chat.timestamp = message.timestamp;
    return message;
  }

  async sendMedia(
    sessionString: string,
    chatId: string,
    data: Uint8Array,
    mimeType: string,
    caption: string
  ): Promise<MessageDto> {
    const chat = this.ensureChat(sessionString, chatId);
    const message: MessageDto = {
      id: String(++this.msgCounter),
      senderId: '0',
      senderName: 'Me',
      text: caption,
      timestamp: new Date().toISOString(),
      isOutgoing: true,
      media: { kind: 'photo', fileName: '', fileSize: data.byteLength, hasPreview: true }
    };
    chat.messages.push(message);
    this.uploads.set(sessionString + ':' + message.id, { data, mimeType });
    chat.chat.lastMessage = caption || '[photo]';
    chat.chat.timestamp = message.timestamp;
    return message;
  }

  async getMediaPreview(
    sessionString: string,
    chatId: string,
    messageId: string
  ): Promise<{ data: Uint8Array; mimeType: string }> {
    const data = this.account(sessionString).find((c) => c.chat.id === chatId);
    if (!data) {
      throw new AppError('CHAT_NOT_FOUND', 'Chat not found.', 404);
    }
    const msg = data.messages.find((m) => m.id === messageId);
    if (!msg || !msg.media || !msg.media.hasPreview) {
      throw new AppError('MEDIA_NOT_FOUND', 'No preview for this message.', 404);
    }
    const uploaded = this.uploads.get(sessionString + ':' + messageId);
    if (uploaded) return uploaded;
    return { data: MOCK_PREVIEW_PNG, mimeType: 'image/png' };
  }

  async logout(_sessionString: string): Promise<void> {
    // Keep the canned data; nothing to invalidate in the mock.
  }
}
