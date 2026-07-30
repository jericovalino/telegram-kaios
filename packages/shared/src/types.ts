/**
 * Shared API DTOs between the KaiOS client and the backend.
 * The KaiOS app itself is plain ES5-ish JavaScript (it cannot import these),
 * but these types are the single source of truth for the JSON contract.
 */

// ---------- Errors ----------

export type ApiErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_PHONE'
  | 'INVALID_CODE'
  | 'CODE_EXPIRED'
  | 'TWO_FACTOR_REQUIRED'
  | 'INVALID_PASSWORD'
  | 'TELEGRAM_ERROR'
  | 'CHAT_NOT_FOUND'
  | 'MEDIA_NOT_FOUND'
  | 'MEDIA_TOO_LARGE'
  | 'MESSAGE_SEND_FAILED'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'NOT_ALLOWED'
  | 'UNKNOWN_ERROR';

export interface ApiError {
  error: {
    code: ApiErrorCode;
    message: string;
    /** Seconds to wait, present only for RATE_LIMITED. */
    retryAfter?: number;
  };
}

// ---------- Auth ----------

export interface RequestCodeBody {
  phoneNumber: string;
}

export interface RequestCodeResponse {
  /** Opaque token identifying the pending login attempt. */
  loginToken: string;
  /** Where Telegram sent the code: app, sms, call, email, ... */
  codeType?: string;
  /** Expected number of digits in the code, when known. */
  codeLength?: number;
}

export interface VerifyCodeBody {
  loginToken: string;
  code: string;
}

export interface ResendCodeBody {
  loginToken: string;
}

export interface ResendCodeResponse {
  codeType?: string;
  codeLength?: number;
}

export interface VerifyTwoFactorBody {
  loginToken: string;
  password: string;
}

export type AuthStepResponse =
  | { status: 'authenticated'; sessionToken: string; user: TelegramUserDto }
  | { status: 'two_factor_required'; loginToken: string };

// ---------- QR login ----------

export interface QrStartResponse {
  loginToken: string;
  /** Inline SVG markup of the QR code to render. */
  qrSvg: string;
}

export interface QrStatusBody {
  loginToken: string;
}

/** Pending returns a (possibly rotated) QR; the other states match AuthStepResponse. */
export type QrStatusResponse = AuthStepResponse | { status: 'pending'; qrSvg: string };

export interface MeResponse {
  user: TelegramUserDto;
}

export interface TelegramUserDto {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  phoneNumber: string;
}

// ---------- Contacts ----------

/**
 * A Telegram contact. Same shape as the user DTO — a private conversation
 * with a contact is simply the contact's peer, so the contact id doubles as
 * the chat id when starting a new conversation.
 */
export type ContactDto = TelegramUserDto;

export interface ContactsResponse {
  contacts: ContactDto[];
}

// ---------- Chats ----------

export interface ChatDto {
  id: string;
  title: string;
  lastMessage: string;
  /** ISO 8601 timestamp of the last message, or empty string. */
  timestamp: string;
  unreadCount: number;
}

export interface ChatsResponse {
  chats: ChatDto[];
}

// ---------- Messages ----------

export type MessageMediaKind =
  | 'photo'
  | 'video'
  | 'sticker'
  | 'voice'
  | 'audio'
  | 'file'
  | 'location'
  | 'contact'
  | 'other';

export interface MessageMediaDto {
  kind: MessageMediaKind;
  /** Original file name, empty when Telegram does not provide one. */
  fileName: string;
  /** Size in bytes, 0 when unknown. */
  fileSize: number;
  /**
   * True when GET /chats/:chatId/messages/:messageId/media returns an
   * image preview (a small thumbnail, not the full-size original).
   */
  hasPreview: boolean;
}

export interface MessageDto {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
  isOutgoing: boolean;
  /** Present when the message carries an attachment. */
  media?: MessageMediaDto;
}

export interface MessagesResponse {
  messages: MessageDto[];
  /** Pass as ?beforeId= to fetch the previous page. Empty when no more. */
  nextBeforeId: string;
}

export interface SendMessageBody {
  text: string;
}

export interface SendMessageResponse {
  message: MessageDto;
}

// ---------- Media upload ----------

/**
 * POST /chats/:chatId/media — raw binary body (no multipart), Content-Type
 * set to the image's real MIME type. Optional caption goes in the X-Caption
 * header, URL-encoded (headers are ASCII-only; query strings end up in logs).
 */
export interface SendMediaResponse {
  message: MessageDto;
}

/** MIME types the upload endpoint accepts (photos only for now). */
export const ALLOWED_MEDIA_MIME_TYPES = ['image/jpeg', 'image/png'] as const;

/** Upload size cap — feature phone photos are well under this. */
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

/** Telegram's limit for a media caption (non-premium accounts). */
export const MAX_CAPTION_LENGTH = 1024;

/** Telegram's hard limit for a single text message. */
export const MAX_MESSAGE_LENGTH = 4096;
