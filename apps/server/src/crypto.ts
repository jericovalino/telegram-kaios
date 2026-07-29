import { createHash, createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/** Opaque bearer token for the KaiOS client. */
export function generateToken(): string {
  return randomBytes(32).toString('hex');
}

/** Tokens are stored hashed so a leaked DB does not leak live sessions. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * AES-256-GCM encryption for Telegram session strings at rest.
 * Format: <iv hex>:<auth tag hex>:<ciphertext hex>
 */
export function encryptSecret(plaintext: string, secret: string): string {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decryptSecret(payload: string, secret: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  const key = deriveKey(secret);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString(
    'utf8'
  );
}

const keyCache = new Map<string, Buffer>();

function deriveKey(secret: string): Buffer {
  let key = keyCache.get(secret);
  if (!key) {
    key = scryptSync(secret, 'kaios-telegram-session', 32);
    keyCache.set(secret, key);
  }
  return key;
}
