import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import { getEnv } from '../config/env.js';

/**
 * OWASP Password Storage Cheat Sheet (X14) minimum Argon2id profile:
 * m = 19456 KiB (19 MiB), t = 2, p = 1.
 */
const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

// Pertahankan paling banyak empat alokasi Argon2 sekaligus di proses ini.
let slots = 4;
const waiters: Array<() => void> = [];
async function withArgonSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (slots > 0) slots--;
  else {
    if (waiters.length >= 64) throw Object.assign(new Error('Coba lagi sebentar.'), { statusCode: 503 });
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  try {
    return await fn();
  } finally {
    const next = waiters.shift();
    if (next) next();
    else slots++;
  }
}

export async function hashPassword(plain: string): Promise<string> {
  return withArgonSlot(() => hash(plain, ARGON2_OPTIONS));
}

export async function verifyPassword(storedHash: string, plain: string): Promise<boolean> {
  try {
    return await withArgonSlot(() => verify(storedHash, plain));
  } catch (err) {
    if (err instanceof Error && 'statusCode' in err) throw err;
    return false;
  }
}

/** 128-bit CSPRNG hex token (exceeds OWASP 64-bit minimum entropy, X13). */
export function generateSecureToken(bytes = 24): string {
  return randomBytes(bytes).toString('hex');
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function generateReceiptCode(): string {
  const part = randomBytes(4).toString('hex').toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `KRZ-${stamp}-${part}`;
}

export function generateRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

/** CSPRNG 6-digit single-use unlock PIN for in-room proctor recovery. */
export function generateSixDigitPin(): string {
  return String(randomInt(100000, 1000000));
}

export function safeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// --- AES-256-GCM helpers for TOTP secrets at rest ---
function getMfaKey(): Buffer {
  const raw = getEnv().MFA_ENCRYPTION_KEY;
  return createHash('sha256').update(raw).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getMfaKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(stored: string): string {
  const [ivHex, tagHex, dataHex] = stored.split(':');
  const decipher = createDecipheriv('aes-256-gcm', getMfaKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const out = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return out.toString('utf8');
}

// --- RFC 6238 TOTP (6 digits, 30s window, SHA-1) ---
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLength = 20): string {
  const buf = randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const clean = input
    .replace(/=+$/g, '')
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotpCode(secretBase32: string, timeMs = Date.now(), stepSec = 30): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, candidate: string, timeMs = Date.now()): boolean {
  if (!/^\d{6}$/.test(candidate)) return false;
  const candBuf = Buffer.from(candidate);
  for (const drift of [-1, 0, 1]) {
    const expected = computeTotpCode(secretBase32, timeMs + drift * 30_000);
    if (timingSafeEqual(candBuf, Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}
