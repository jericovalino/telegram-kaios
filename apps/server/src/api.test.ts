import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import type { Config } from './config.js';
import { MockTelegramGateway } from './telegram/mock.js';

const testConfig: Config = {
  port: 0,
  host: '127.0.0.1',
  databaseUrl: ':memory:',
  sessionSecret: 'test-secret-test-secret-test-secret!',
  telegramApiId: 0,
  telegramApiHash: '',
  mockTelegram: true,
  allowedPhones: []
};

let app: FastifyInstance;

beforeEach(async () => {
  app = await buildApp(testConfig, {
    gateway: new MockTelegramGateway(),
    databaseUrl: ':memory:',
    logger: false
  });
});

afterEach(async () => {
  await app.close();
});

async function post(path: string, body: unknown, token?: string) {
  const res = await app.inject({
    method: 'POST',
    url: path,
    payload: body as object,
    headers: token ? { authorization: `Bearer ${token}` } : {}
  });
  return { status: res.statusCode, body: res.json() };
}

async function get(path: string, token?: string) {
  const res = await app.inject({
    method: 'GET',
    url: path,
    headers: token ? { authorization: `Bearer ${token}` } : {}
  });
  return { status: res.statusCode, body: res.json() };
}

/** Full happy-path login without 2FA; returns the session token. */
async function login(phone = '+14155550101'): Promise<string> {
  const req = await post('/auth/request-code', { phoneNumber: phone });
  assert.equal(req.status, 200);
  const verify = await post('/auth/verify-code', {
    loginToken: req.body.loginToken,
    code: '12345'
  });
  assert.equal(verify.status, 200);
  assert.equal(verify.body.status, 'authenticated');
  return verify.body.sessionToken;
}

describe('auth', () => {
  test('rejects invalid phone numbers', async () => {
    const res = await post('/auth/request-code', { phoneNumber: 'abc' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_PHONE');
  });

  test('rejects a wrong verification code', async () => {
    const req = await post('/auth/request-code', { phoneNumber: '+14155550101' });
    const res = await post('/auth/verify-code', {
      loginToken: req.body.loginToken,
      code: '99999'
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_CODE');
  });

  test('resends the code and reports the delivery channel', async () => {
    const req = await post('/auth/request-code', { phoneNumber: '+14155550101' });
    assert.equal(req.body.codeType, 'app');
    const resend = await post('/auth/resend-code', { loginToken: req.body.loginToken });
    assert.equal(resend.status, 200);
    assert.equal(resend.body.codeType, 'sms');

    const bad = await post('/auth/resend-code', { loginToken: 'nope' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'CODE_EXPIRED');
  });

  test('rejects an unknown login token', async () => {
    const res = await post('/auth/verify-code', { loginToken: 'nope', code: '12345' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'CODE_EXPIRED');
  });

  test('logs in without 2FA and returns the user', async () => {
    const req = await post('/auth/request-code', { phoneNumber: '+14155550101' });
    const res = await post('/auth/verify-code', {
      loginToken: req.body.loginToken,
      code: '12345'
    });
    assert.equal(res.body.status, 'authenticated');
    assert.ok(res.body.sessionToken.length >= 64);
    assert.equal(res.body.user.phoneNumber, '+14155550101');
  });

  test('requires 2FA for phones ending in 2, accepts correct password', async () => {
    const req = await post('/auth/request-code', { phoneNumber: '+14155550102' });
    const code = await post('/auth/verify-code', {
      loginToken: req.body.loginToken,
      code: '12345'
    });
    assert.equal(code.body.status, 'two_factor_required');

    const bad = await post('/auth/verify-2fa', {
      loginToken: code.body.loginToken,
      password: 'wrong'
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'INVALID_PASSWORD');

    const good = await post('/auth/verify-2fa', {
      loginToken: code.body.loginToken,
      password: 'hunter2'
    });
    assert.equal(good.body.status, 'authenticated');
    assert.ok(good.body.sessionToken);
  });

  test('GET /auth/me returns the logged-in user', async () => {
    const token = await login();
    const res = await get('/auth/me', token);
    assert.equal(res.status, 200);
    assert.equal(res.body.user.firstName, 'Mock');
  });

  test('logout invalidates the session', async () => {
    const token = await login();
    const out = await post('/auth/logout', {}, token);
    assert.equal(out.status, 200);
    const me = await get('/auth/me', token);
    assert.equal(me.status, 401);
    assert.equal(me.body.error.code, 'AUTH_REQUIRED');
  });
});

describe('QR login', () => {
  test('start returns a QR, polling eventually authenticates', async () => {
    const start = await post('/auth/qr/start', {});
    assert.equal(start.status, 200);
    assert.ok(start.body.loginToken);
    assert.ok(start.body.qrSvg.indexOf('<svg') === 0);

    // Mock gateway stays pending for the first two polls.
    let res = await post('/auth/qr/status', { loginToken: start.body.loginToken });
    assert.equal(res.body.status, 'pending');
    assert.ok(res.body.qrSvg.indexOf('<svg') === 0);
    res = await post('/auth/qr/status', { loginToken: start.body.loginToken });
    assert.equal(res.body.status, 'pending');

    res = await post('/auth/qr/status', { loginToken: start.body.loginToken });
    assert.equal(res.body.status, 'authenticated');
    assert.ok(res.body.sessionToken);

    const me = await get('/auth/me', res.body.sessionToken);
    assert.equal(me.status, 200);
  });

  test('status with an unknown login token fails', async () => {
    const res = await post('/auth/qr/status', { loginToken: 'nope' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'CODE_EXPIRED');
  });
});

describe('protected endpoints', () => {
  test('reject missing token', async () => {
    const res = await get('/chats');
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'AUTH_REQUIRED');
  });

  test('reject a garbage token', async () => {
    const res = await get('/chats', 'not-a-real-token');
    assert.equal(res.status, 401);
  });
});

describe('chats and messages', () => {
  test('returns the chat list, newest first', async () => {
    const token = await login();
    const res = await get('/chats', token);
    assert.equal(res.status, 200);
    assert.ok(res.body.chats.length >= 3);
    assert.ok(res.body.chats[0].timestamp >= res.body.chats[1].timestamp);
    const chat = res.body.chats[0];
    assert.ok(chat.id && chat.title && typeof chat.lastMessage === 'string');
  });

  test('returns messages with pagination', async () => {
    const token = await login();
    const chats = await get('/chats', token);
    const chatId = chats.body.chats.find((c: { title: string }) => c.title === 'John').id;

    const page1 = await get(`/chats/${chatId}/messages?limit=2`, token);
    assert.equal(page1.status, 200);
    assert.equal(page1.body.messages.length, 2);
    assert.ok(page1.body.nextBeforeId);

    const page2 = await get(
      `/chats/${chatId}/messages?limit=2&beforeId=${page1.body.nextBeforeId}`,
      token
    );
    assert.equal(page2.status, 200);
    assert.ok(page2.body.messages.length >= 1);
    // No overlap between pages.
    const ids1 = new Set(page1.body.messages.map((m: { id: string }) => m.id));
    for (const m of page2.body.messages) {
      assert.ok(!ids1.has(m.id));
    }
  });

  test('404s for an unknown chat', async () => {
    const token = await login();
    const res = await get('/chats/999999/messages', token);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'CHAT_NOT_FOUND');
  });

  test('sends a message and it appears in history', async () => {
    const token = await login();
    const chats = await get('/chats', token);
    const chatId = chats.body.chats[0].id;

    const sent = await post(`/chats/${chatId}/messages`, { text: 'Hello from tests' }, token);
    assert.equal(sent.status, 200);
    assert.equal(sent.body.message.text, 'Hello from tests');
    assert.equal(sent.body.message.isOutgoing, true);

    const history = await get(`/chats/${chatId}/messages`, token);
    const last = history.body.messages[history.body.messages.length - 1];
    assert.equal(last.text, 'Hello from tests');
  });

  test('media messages carry a media descriptor', async () => {
    const token = await login();
    const res = await get('/chats/101/messages', token);
    assert.equal(res.status, 200);
    const withMedia = res.body.messages.filter(
      (m: { media?: { kind: string } }) => m.media
    );
    assert.ok(withMedia.length >= 1);
    assert.equal(withMedia[0].media.kind, 'photo');
    assert.equal(withMedia[0].media.hasPreview, true);
  });

  test('serves an image preview for photo messages', async () => {
    const token = await login();
    const history = await get('/chats/101/messages', token);
    const photoMsg = history.body.messages.find(
      (m: { media?: { hasPreview: boolean } }) => m.media && m.media.hasPreview
    );
    assert.ok(photoMsg, 'seed data should contain a photo message');

    const res = await app.inject({
      method: 'GET',
      url: `/chats/101/messages/${photoMsg.id}/media`,
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-type']), /^image\//);
    assert.ok(res.rawPayload.length > 0);
    // PNG magic bytes — the payload is a real image, not JSON.
    assert.equal(res.rawPayload[0], 0x89);
  });

  test('404s for a preview on a text-only message', async () => {
    const token = await login();
    const history = await get('/chats/101/messages', token);
    const textMsg = history.body.messages.find(
      (m: { media?: unknown }) => !m.media
    );
    const res = await get(`/chats/101/messages/${textMsg.id}/media`, token);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'MEDIA_NOT_FOUND');
  });

  test('rejects empty and oversized messages', async () => {
    const token = await login();
    const chats = await get('/chats', token);
    const chatId = chats.body.chats[0].id;

    const empty = await post(`/chats/${chatId}/messages`, { text: '   ' }, token);
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.code, 'VALIDATION_ERROR');

    const huge = await post(`/chats/${chatId}/messages`, { text: 'x'.repeat(5000) }, token);
    assert.equal(huge.status, 400);
    assert.equal(huge.body.error.code, 'VALIDATION_ERROR');
  });
});

describe('contacts', () => {
  test('requires auth', async () => {
    const res = await get('/contacts');
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'AUTH_REQUIRED');
  });

  test('returns the contact list', async () => {
    const token = await login();
    const res = await get('/contacts', token);
    assert.equal(res.status, 200);
    assert.ok(res.body.contacts.length >= 4);
    const contact = res.body.contacts[0];
    assert.ok(contact.id && contact.firstName);
  });

  test('starts a new conversation with a contact that has no chat yet', async () => {
    const token = await login();
    const contacts = await get('/contacts', token);
    const bob = contacts.body.contacts.find(
      (c: { firstName: string }) => c.firstName === 'Bob'
    );
    assert.ok(bob, 'seed contacts should include Bob');

    // No dialog yet: not in the chat list, but history is an empty page,
    // not a 404 (the contact id doubles as the chat id).
    const before = await get('/chats', token);
    assert.ok(!before.body.chats.some((c: { id: string }) => c.id === bob.id));
    const empty = await get(`/chats/${bob.id}/messages`, token);
    assert.equal(empty.status, 200);
    assert.equal(empty.body.messages.length, 0);

    // The first send creates the dialog.
    const sent = await post(`/chats/${bob.id}/messages`, { text: 'Hi Bob!' }, token);
    assert.equal(sent.status, 200);
    assert.equal(sent.body.message.text, 'Hi Bob!');

    const after = await get('/chats', token);
    const chat = after.body.chats.find((c: { id: string }) => c.id === bob.id);
    assert.ok(chat, 'new conversation should appear in the chat list');
    assert.equal(chat.title, 'Bob Ross');
    assert.equal(chat.lastMessage, 'Hi Bob!');
  });

  test('messaging a non-contact unknown id still 404s', async () => {
    const token = await login();
    const res = await post('/chats/424242/messages', { text: 'hello?' }, token);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'CHAT_NOT_FOUND');
  });
});

describe('media upload', () => {
  const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

  async function upload(chatId: string, token: string, opts?: {
    body?: Buffer;
    contentType?: string;
    caption?: string;
  }) {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      'content-type': opts?.contentType ?? 'image/jpeg'
    };
    if (opts?.caption !== undefined) {
      headers['x-caption'] = encodeURIComponent(opts.caption);
    }
    const res = await app.inject({
      method: 'POST',
      url: `/chats/${chatId}/media`,
      payload: opts?.body ?? JPEG_BYTES,
      headers
    });
    return { status: res.statusCode, body: res.json() };
  }

  test('uploads a photo with a caption and it appears in history', async () => {
    const token = await login();
    const res = await upload('101', token, { caption: 'look at this' });
    assert.equal(res.status, 200);
    assert.equal(res.body.message.isOutgoing, true);
    assert.equal(res.body.message.text, 'look at this');
    assert.equal(res.body.message.media.kind, 'photo');
    assert.equal(res.body.message.media.hasPreview, true);

    const history = await get('/chats/101/messages', token);
    const last = history.body.messages[history.body.messages.length - 1];
    assert.equal(last.id, res.body.message.id);

    // The preview endpoint serves back the uploaded bytes.
    const preview = await app.inject({
      method: 'GET',
      url: `/chats/101/messages/${res.body.message.id}/media`,
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(preview.statusCode, 200);
    assert.equal(String(preview.headers['content-type']).split(';')[0], 'image/jpeg');
    assert.deepEqual(preview.rawPayload, JPEG_BYTES);
  });

  test('rejects unsupported content types', async () => {
    const token = await login();
    const res = await upload('101', token, { contentType: 'application/pdf' });
    assert.equal(res.status, 415);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  });

  test('rejects an empty body', async () => {
    const token = await login();
    const res = await upload('101', token, { body: Buffer.alloc(0) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  });

  test('round-trips a non-ASCII caption', async () => {
    const token = await login();
    const res = await upload('101', token, { caption: 'привет ☕' });
    assert.equal(res.status, 200);
    assert.equal(res.body.message.text, 'привет ☕');
  });

  test('rejects a malformed caption header', async () => {
    const token = await login();
    const res = await app.inject({
      method: 'POST',
      url: '/chats/101/media',
      payload: JPEG_BYTES,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'image/jpeg',
        'x-caption': '%zz'
      }
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'VALIDATION_ERROR');
  });

  test('rejects an over-limit caption', async () => {
    const token = await login();
    const res = await upload('101', token, { caption: 'x'.repeat(1100) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  });

  test('rejects a body over the size cap with MEDIA_TOO_LARGE', async () => {
    const token = await login();
    const res = await upload('101', token, { body: Buffer.alloc(10 * 1024 * 1024 + 1) });
    assert.equal(res.status, 413);
    assert.equal(res.body.error.code, 'MEDIA_TOO_LARGE');
  });

  test('404s for an unknown chat', async () => {
    const token = await login();
    const res = await upload('999', token);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'CHAT_NOT_FOUND');
  });

  test('requires auth', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/chats/101/media',
      payload: JPEG_BYTES,
      headers: { 'content-type': 'image/jpeg' }
    });
    assert.equal(res.statusCode, 401);
  });
});

describe('phone allowlist', () => {
  test('blocks logins from phones not on the list, allows listed ones', async () => {
    const lockedApp = await buildApp(
      { ...testConfig, allowedPhones: ['14155550101'] },
      { gateway: new MockTelegramGateway(), databaseUrl: ':memory:', logger: false }
    );
    try {
      const denied = await lockedApp.inject({
        method: 'POST',
        url: '/auth/request-code',
        payload: { phoneNumber: '+14155559999' }
      });
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.json().error.code, 'NOT_ALLOWED');

      const ok = await lockedApp.inject({
        method: 'POST',
        url: '/auth/request-code',
        payload: { phoneNumber: '+14155550101' }
      });
      assert.equal(ok.statusCode, 200);

      // QR flow: account only known after the scan — must be rejected then.
      const qr = await lockedApp.inject({ method: 'POST', url: '/auth/qr/start', payload: {} });
      const lt = qr.json().loginToken;
      let last;
      for (let i = 0; i < 3; i++) {
        last = await lockedApp.inject({
          method: 'POST',
          url: '/auth/qr/status',
          payload: { loginToken: lt }
        });
      }
      // Mock QR authenticates as +19999999999, which is not on the list.
      assert.equal(last!.statusCode, 403);
      assert.equal(last!.json().error.code, 'NOT_ALLOWED');
    } finally {
      await lockedApp.close();
    }
  });
});

describe('rate limiting', () => {
  test('request-code is limited per IP', async () => {
    let lastStatus = 0;
    for (let i = 0; i < 6; i++) {
      const res = await post('/auth/request-code', { phoneNumber: '+14155550101' });
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  });
});

describe('error envelope', () => {
  test('unknown routes use the standard error shape', async () => {
    const res = await get('/definitely-not-a-route');
    assert.equal(res.status, 404);
    assert.ok(res.body.error.code);
    assert.ok(res.body.error.message);
  });
});
