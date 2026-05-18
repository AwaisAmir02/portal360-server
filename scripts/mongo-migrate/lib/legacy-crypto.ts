import { createDecipheriv } from 'crypto';
import { encryptIntegrationSecret } from '../../../src/common/crypto/integration-token.crypto';

const IV_LEN = 16;

/** Legacy FILE_ENCRYPTION_KEY — AES-256-CBC (iv + ciphertext) stored as hex. */
export function decryptLegacyHexSecret(hex: string, keyHex: string): string | null {
  if (!hex || !keyHex) return null;
  try {
    const key = Buffer.from(keyHex.trim(), 'hex');
    if (key.length !== 32) return null;
    const encrypted = Buffer.from(hex, 'hex');
    const iv = encrypted.subarray(0, IV_LEN);
    const data = encrypted.subarray(IV_LEN);
    const decipher = createDecipheriv('aes-256-cbc', key, iv);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

/** Re-wrap legacy token for Prisma IntegrationConnection (AES-256-GCM). */
export function migrateTokenToV2(
  legacyValue: string | undefined | null,
  legacyKeyHex: string | undefined,
  v2KeyHex: string,
): string | null {
  if (!legacyValue?.trim()) return null;
  let plain = legacyValue.trim();
  if (/^[0-9a-f]+$/i.test(plain) && plain.length > 32 && legacyKeyHex) {
    const decrypted = decryptLegacyHexSecret(plain, legacyKeyHex);
    if (decrypted) plain = decrypted;
  }
  return encryptIntegrationSecret(plain, v2KeyHex);
}
