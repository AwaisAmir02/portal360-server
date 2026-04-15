import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 16;
const TAG_LEN = 16;
const ENCRYPTED_PAYLOAD_MIN_LEN = IV_LEN + TAG_LEN;
const HEX_256_KEY_RE = /^[0-9a-fA-F]{64}$/;

function requireKey(encryptionKeyHex: string): Buffer {
  const raw = encryptionKeyHex.trim();
  if (!HEX_256_KEY_RE.test(raw)) {
    throw new Error(
      'FILE_ENCRYPTION_KEY must be 64 hex characters (32 bytes).',
    );
  }
  return Buffer.from(raw, 'hex');
}

/** Stored format: iv(16) || tag(16) || ciphertext. */
export function encryptStoredFileBuffer(
  input: Buffer,
  encryptionKeyHex: string,
): Buffer {
  const key = requireKey(encryptionKeyHex);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

export function decryptStoredFileBuffer(
  input: Buffer,
  encryptionKeyHex: string,
): Buffer {
  if (input.length < ENCRYPTED_PAYLOAD_MIN_LEN) {
    throw new Error('Encrypted file payload is malformed (too short).');
  }

  const key = requireKey(encryptionKeyHex);
  const iv = input.subarray(0, IV_LEN);
  const tag = input.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const encrypted = input.subarray(IV_LEN + TAG_LEN);
  try {
    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    throw new Error(
      'Unable to decrypt stored file buffer. Data may be corrupted or the key is incorrect.',
    );
  }
}
