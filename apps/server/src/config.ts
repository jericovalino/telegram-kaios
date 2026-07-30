import 'dotenv/config';

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  sessionSecret: string;
  telegramApiId: number;
  telegramApiHash: string;
  /** True when Telegram credentials are missing — server runs with the mock Telegram layer. */
  mockTelegram: boolean;
  /**
   * Use Telegram's WebSocket (WSS) endpoints instead of raw MTProto TCP.
   * Needed on networks whose firewalls reset MTProto connections (DPI).
   */
  telegramWsTransport: boolean;
  /**
   * Digits-only phone numbers allowed to log in. Empty = anyone (fine for
   * local dev; set this before exposing the server to the internet).
   */
  allowedPhones: string[];
}

export function loadConfig(): Config {
  const rawApiId = (process.env.TELEGRAM_API_ID || '').trim();
  const telegramApiHash = (process.env.TELEGRAM_API_HASH || '').trim();
  // Catch quoted/typo'd values loudly instead of silently falling back to mock.
  if (rawApiId && !/^[0-9]+$/.test(rawApiId)) {
    throw new Error(
      'TELEGRAM_API_ID must be plain digits (no quotes). Got: ' + rawApiId.replace(/[0-9]/g, 'd')
    );
  }
  if (telegramApiHash && !/^[0-9a-f]{32}$/i.test(telegramApiHash)) {
    throw new Error('TELEGRAM_API_HASH must be 32 hex characters (no quotes).');
  }
  const telegramApiId = Number(rawApiId || 0);
  const sessionSecret = process.env.SESSION_SECRET || '';
  const mockTelegram = !telegramApiId || !telegramApiHash;

  if (!mockTelegram && sessionSecret.length < 32) {
    throw new Error(
      'SESSION_SECRET must be at least 32 characters when Telegram credentials are configured.'
    );
  }

  const allowedPhones = (process.env.ALLOWED_TELEGRAM_PHONES || '')
    .split(',')
    .map((p) => p.replace(/[^0-9]/g, ''))
    .filter((p) => p.length > 0);

  return {
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '0.0.0.0',
    databaseUrl: process.env.DATABASE_URL || './data/app.sqlite',
    sessionSecret,
    telegramApiId,
    telegramApiHash,
    mockTelegram,
    telegramWsTransport: (process.env.TELEGRAM_TRANSPORT || '').trim().toLowerCase() === 'ws',
    allowedPhones
  };
}
