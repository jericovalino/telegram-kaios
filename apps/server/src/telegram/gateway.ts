import type { ChatDto, ContactDto, MessageDto, TelegramUserDto } from '@kaios-telegram/shared';

/**
 * Abstraction over Telegram. Two implementations:
 *  - MockTelegramGateway: in-memory fake, used when TELEGRAM_API_ID/HASH are
 *    not configured (UI development, API tests).
 *  - MtcuteTelegramGateway: real MTProto via @mtcute/node (Phase 4+).
 *
 * Login is a multi-step handshake identified by loginId; the gateway owns the
 * pending state between steps and never exposes MTProto internals upward.
 */

export type CodeResult =
  | { status: 'authenticated'; user: TelegramUserDto; sessionString: string }
  | { status: 'two_factor_required' };

export type QrPollResult = CodeResult | { status: 'pending'; url: string };

export interface TelegramGateway {
  /** Step 1: send a login code to the phone. Returns a handle to the pending login. */
  startLogin(
    phoneNumber: string
  ): Promise<{ loginId: string; codeType?: string; codeLength?: number }>;

  /** Ask Telegram to re-send the code via the next delivery method (e.g. app → SMS). */
  resendCode(loginId: string): Promise<{ codeType?: string; codeLength?: number }>;

  /** Step 2: submit the verification code. */
  submitCode(loginId: string, code: string): Promise<CodeResult>;

  /** Step 3 (only when two_factor_required): submit the cloud password. */
  submitPassword(loginId: string, password: string): Promise<CodeResult>;

  /** Abort a pending login and free its resources. */
  cancelLogin(loginId: string): Promise<void>;

  // ---- QR login (no code delivery involved) ----

  /** Begin a QR login. The returned url is a tg://login link to render as a QR. */
  startQrLogin(): Promise<{ loginId: string; url: string }>;

  /**
   * Poll a QR login. Returns pending (with the current, possibly rotated url),
   * two_factor_required (submit via submitPassword), or the final result.
   * Throws once on failure/expiry, after which the loginId is gone.
   */
  getQrStatus(loginId: string): Promise<QrPollResult>;

  // ---- Authenticated operations. sessionString is the persisted MTProto session. ----

  getChats(sessionString: string): Promise<ChatDto[]>;

  /**
   * The account's contact list. A contact's id is also the chat id of the
   * private conversation with them (which may not exist as a dialog yet —
   * getMessages returns an empty page and the first send creates it).
   */
  getContacts(sessionString: string): Promise<ContactDto[]>;

  getMessages(
    sessionString: string,
    chatId: string,
    limit: number,
    beforeId?: string
  ): Promise<{ messages: MessageDto[]; nextBeforeId: string }>;

  sendMessage(sessionString: string, chatId: string, text: string): Promise<MessageDto>;

  /**
   * Upload a photo (JPEG/PNG bytes) and send it to the chat, with an
   * optional caption. The route layer enforces size and MIME-type limits.
   */
  sendMedia(
    sessionString: string,
    chatId: string,
    data: Uint8Array,
    mimeType: string,
    caption: string
  ): Promise<MessageDto>;

  /**
   * Small image preview (thumbnail) for a media message whose DTO advertises
   * hasPreview. Throws MEDIA_NOT_FOUND when the message has no preview.
   */
  getMediaPreview(
    sessionString: string,
    chatId: string,
    messageId: string
  ): Promise<{ data: Uint8Array; mimeType: string }>;

  /** Invalidate the Telegram session server-side (best effort). */
  logout(sessionString: string): Promise<void>;
}
