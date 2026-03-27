import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 16;
const TAG_LEN = 16;

function requireKey(encryptionKeyHex: string): Buffer {
  const key = Buffer.from(encryptionKeyHex.trim(), 'hex');
  if (key.length !== 32) {
    throw new Error(
      'INTEGRATION_ENCRYPTION_KEY must be 64 hex characters (32 bytes).',
    );
  }
  return key;
}

/** Encrypt for storage in DB (AES-256-GCM). Output: base64(iv || tag || ciphertext). */
export function encryptIntegrationSecret(
  plain: string,
  encryptionKeyHex: string,
): string {
  const key = requireKey(encryptionKeyHex);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

export function decryptIntegrationSecret(
  encB64: string,
  encryptionKeyHex: string,
): string {
  const key = requireKey(encryptionKeyHex);
  const buf = Buffer.from(encB64, 'base64');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ciphertext = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
}
