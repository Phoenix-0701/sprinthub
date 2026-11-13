import { Injectable } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 32768,
  r = 8,
  p = 3;
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N, r, p, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}
@Injectable()
export class PasswordService {
  async hash(password: string) {
    const salt = randomBytes(16);
    const key = await derive(password, salt);
    return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${key.toString('hex')}`;
  }
  async verify(password: string, encoded: string | null) {
    const parts = encoded?.split('$');
    const valid =
      parts?.length === 6 &&
      parts[0] === 'scrypt' &&
      parts[1] === String(N) &&
      parts[2] === String(r) &&
      parts[3] === String(p) &&
      /^[0-9a-f]{32}$/.test(parts[4]) &&
      /^[0-9a-f]{128}$/.test(parts[5]);
    // Same expensive derivation for absent users/hashes; never accept the dummy value.
    const actual = await derive(
      password,
      valid ? Buffer.from(parts[4], 'hex') : Buffer.alloc(16),
    );
    const expected = valid ? Buffer.from(parts[5], 'hex') : Buffer.alloc(64);
    return timingSafeEqual(actual, expected) && !!valid;
  }
}
