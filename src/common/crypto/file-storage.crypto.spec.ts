import {
  decryptStoredFileBuffer,
  encryptStoredFileBuffer,
} from './file-storage.crypto';

describe('file-storage.crypto', () => {
  const key = 'a'.repeat(64);
  const otherKey = 'b'.repeat(64);

  it('encrypts and decrypts a buffer round-trip', () => {
    const source = Buffer.from('portal360 secure content', 'utf8');
    const encrypted = encryptStoredFileBuffer(source, key);
    const decrypted = decryptStoredFileBuffer(encrypted, key);

    expect(decrypted.equals(source)).toBe(true);
    expect(encrypted.equals(source)).toBe(false);
  });

  it('rejects invalid key format', () => {
    expect(() =>
      encryptStoredFileBuffer(Buffer.from('data'), 'not-a-valid-hex-key'),
    ).toThrow('FILE_ENCRYPTION_KEY must be 64 hex characters (32 bytes).');
  });

  it('rejects malformed encrypted payload', () => {
    expect(() => decryptStoredFileBuffer(Buffer.alloc(8), key)).toThrow(
      'Encrypted file payload is malformed (too short).',
    );
  });

  it('rejects decryption with wrong key', () => {
    const encrypted = encryptStoredFileBuffer(Buffer.from('secret'), key);

    expect(() => decryptStoredFileBuffer(encrypted, otherKey)).toThrow(
      'Unable to decrypt stored file buffer. Data may be corrupted or the key is incorrect.',
    );
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptStoredFileBuffer(Buffer.from('secret'), key);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0x01;

    expect(() => decryptStoredFileBuffer(tampered, key)).toThrow(
      'Unable to decrypt stored file buffer. Data may be corrupted or the key is incorrect.',
    );
  });
});
