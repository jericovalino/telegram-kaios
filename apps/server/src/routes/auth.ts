import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import type {
  AuthStepResponse,
  MeResponse,
  QrStartResponse,
  QrStatusBody,
  QrStatusResponse,
  RequestCodeBody,
  RequestCodeResponse,
  ResendCodeBody,
  ResendCodeResponse,
  VerifyCodeBody,
  VerifyTwoFactorBody
} from '@kaios-telegram/shared';
import { AppError } from '../app.js';
import type { AppContext } from '../context.js';
import { generateToken, hashToken, encryptSecret } from '../crypto.js';
import * as store from '../db.js';
import type { CodeResult } from '../telegram/gateway.js';
import { requireAuth } from './middleware.js';

const LOGIN_TTL_MS = 10 * 60 * 1000;
const PHONE_RE = /^\+?[0-9]{6,15}$/;

/** Tight per-IP limits on everything that can start or advance a login. */
function limited(max: number) {
  return { config: { rateLimit: { max, timeWindow: '1 minute' } } };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post<{ Body: RequestCodeBody }>('/auth/request-code', limited(5), async (req): Promise<RequestCodeResponse> => {
    const phone = String(req.body?.phoneNumber || '').replace(/\s+/g, '');
    if (!PHONE_RE.test(phone)) {
      throw new AppError('INVALID_PHONE', 'Enter a valid phone number in international format.');
    }
    assertPhoneAllowed(ctx, phone);
    const { loginId, codeType, codeLength } = await ctx.gateway.startLogin(phone);
    // Delivery channel only — never the code itself.
    req.log.info({ codeType }, 'login code requested');
    const loginToken = generateToken();
    ctx.pendingLogins.set(loginToken, { loginId, expiresAt: Date.now() + LOGIN_TTL_MS });
    return { loginToken, codeType, codeLength };
  });

  app.post<{ Body: ResendCodeBody }>('/auth/resend-code', limited(3), async (req): Promise<ResendCodeResponse> => {
    const { pending } = getPending(ctx, req.body?.loginToken);
    const result = await ctx.gateway.resendCode(pending.loginId);
    req.log.info({ codeType: result.codeType }, 'login code resent');
    return result;
  });

  app.post<{ Body: VerifyCodeBody }>('/auth/verify-code', limited(10), async (req): Promise<AuthStepResponse> => {
    const { loginToken, pending } = getPending(ctx, req.body?.loginToken);
    const code = String(req.body?.code || '').trim();
    if (!/^[0-9]{4,8}$/.test(code)) {
      throw new AppError('INVALID_CODE', 'Enter the verification code.');
    }
    const result = await ctx.gateway.submitCode(pending.loginId, code);
    return finishStep(ctx, loginToken, result);
  });

  app.post<{ Body: VerifyTwoFactorBody }>('/auth/verify-2fa', limited(10), async (req): Promise<AuthStepResponse> => {
    const { loginToken, pending } = getPending(ctx, req.body?.loginToken);
    const password = String(req.body?.password || '');
    if (password.length === 0) {
      throw new AppError('INVALID_PASSWORD', 'Enter your password.');
    }
    const result = await ctx.gateway.submitPassword(pending.loginId, password);
    return finishStep(ctx, loginToken, result);
  });

  app.post('/auth/qr/start', limited(5), async (req): Promise<QrStartResponse> => {
    const { loginId, url } = await ctx.gateway.startQrLogin();
    req.log.info('qr login started');
    const loginToken = generateToken();
    ctx.pendingLogins.set(loginToken, { loginId, expiresAt: Date.now() + LOGIN_TTL_MS });
    return { loginToken, qrSvg: await toQrSvg(url) };
  });

  app.post<{ Body: QrStatusBody }>('/auth/qr/status', limited(60), async (req): Promise<QrStatusResponse> => {
    const { loginToken, pending } = getPending(ctx, req.body?.loginToken);
    const result = await ctx.gateway.getQrStatus(pending.loginId);
    if (result.status === 'pending') {
      return { status: 'pending', qrSvg: await toQrSvg(result.url) };
    }
    return finishStep(ctx, loginToken, result);
  });

  app.get('/auth/me', { preHandler: requireAuth(ctx) }, async (req): Promise<MeResponse> => {
    const user = store.getUserById(ctx.db, req.userId);
    if (!user) {
      throw new AppError('AUTH_REQUIRED', 'Session is no longer valid.', 401);
    }
    return {
      user: {
        id: user.telegram_user_id,
        firstName: user.first_name,
        lastName: user.last_name,
        username: user.username,
        phoneNumber: user.phone_number
      }
    };
  });

  app.post('/auth/logout', { preHandler: requireAuth(ctx) }, async (req) => {
    try {
      await ctx.gateway.logout(req.telegramSession);
    } catch {
      // Best effort — always drop the local session.
    }
    store.deleteTelegramSession(ctx.db, req.userId);
    const token = String(req.headers.authorization || '').slice('Bearer '.length);
    store.deleteSession(ctx.db, hashToken(token));
    return { ok: true };
  });
}

function toQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
}

function getPending(ctx: AppContext, rawToken: unknown) {
  const loginToken = String(rawToken || '');
  const pending = ctx.pendingLogins.get(loginToken);
  if (!pending || pending.expiresAt < Date.now()) {
    ctx.pendingLogins.delete(loginToken);
    throw new AppError('CODE_EXPIRED', 'Login attempt expired. Start over.');
  }
  return { loginToken, pending };
}

/**
 * The allowlist keeps a publicly reachable server from being used as an open
 * Telegram relay. Checked before contacting Telegram (code flow), and again
 * after authentication (both flows — the only reliable point for QR logins,
 * where the account is unknown until the scan happens).
 */
function assertPhoneAllowed(ctx: AppContext, phone: string): void {
  if (ctx.config.allowedPhones.length === 0) return;
  const digits = phone.replace(/[^0-9]/g, '');
  if (!digits || !ctx.config.allowedPhones.includes(digits)) {
    throw new AppError('NOT_ALLOWED', 'This server is private.', 403);
  }
}

function finishStep(ctx: AppContext, loginToken: string, result: CodeResult): AuthStepResponse {
  if (result.status === 'two_factor_required') {
    // Same loginToken continues into the 2FA step.
    return { status: 'two_factor_required', loginToken };
  }

  ctx.pendingLogins.delete(loginToken);

  try {
    assertPhoneAllowed(ctx, result.user.phoneNumber);
  } catch (err) {
    // Kill the just-created Telegram session; nothing is persisted for them.
    void ctx.gateway.logout(result.sessionString).catch(() => {});
    throw err;
  }

  const user = store.upsertUser(ctx.db, {
    telegramUserId: result.user.id,
    firstName: result.user.firstName,
    lastName: result.user.lastName,
    username: result.user.username,
    phoneNumber: result.user.phoneNumber
  });

  const secret = ctx.config.sessionSecret || 'dev-only-insecure-secret-for-mock-mode';
  store.saveTelegramSession(ctx.db, user.id, encryptSecret(result.sessionString, secret));

  const sessionToken = generateToken();
  store.createSession(ctx.db, hashToken(sessionToken), user.id);

  return { status: 'authenticated', sessionToken, user: result.user };
}
