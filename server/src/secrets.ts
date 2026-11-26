// Encrypts sensitive values (vendor tax IDs and bank details) before they go in the database.
//
// AES-256-GCM with a 32-byte key that never goes in the database:
//   - BEAMAN_DATA_KEY (base64) if set, e.g. on Azure, or
//   - <data folder>/secrets/data.key, made on first use on this computer.
//
// Back up the key separately from the database. Without it, encrypted values
// can't be read, and with it plus a database copy, they can.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

const VERSION = 'v1';
let cached: Buffer | null = null;

export const keyFile = () => join(config.dataDir, 'secrets', 'data.key');

function loadKey(): Buffer {
  if (cached) return cached;
  const fromEnv = process.env.BEAMAN_DATA_KEY;
  let key: Buffer;
  if (fromEnv) {
    key = Buffer.from(fromEnv, 'base64');
  } else {
    const file = keyFile();
    if (!existsSync(file)) {
      mkdirSync(join(config.dataDir, 'secrets'), { recursive: true });
      writeFileSync(file, randomBytes(32).toString('base64') + '\n', { flag: 'wx' });
      try { chmodSync(file, 0o600); } catch { /* not supported on every file system */ }
    }
    key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  }
  if (key.length !== 32) throw new Error('The data encryption key must be 32 bytes, base64 encoded.');
  cached = key;
  return key;
}

/** Encrypts text to "v1:<base64 of iv + tag + ciphertext>". */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', loadKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

/** Reverses encrypt(). Throws if the value was changed or made with another key. */
export function decrypt(stored: string): string {
  const [version, data] = stored.split(':');
  if (version !== VERSION || !data) throw new Error('Unknown encrypted value format');
  const raw = Buffer.from(data, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', loadKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/** The last 4 letters or digits, for showing a masked value. */
export const last4 = (s: string) => s.replace(/[^0-9A-Za-z]/g, '').slice(-4);
