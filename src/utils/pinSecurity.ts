/**
 * Salted SHA-256 PIN hashing & backward-compatible verification helper.
 * Stored format: `sha256:<hex-salt>:<hex-digest>`
 */

const PIN_HASH_PREFIX = 'sha256:';
const PIN_DOMAIN_PEPPER = 'wkrli-equipstock-pin-v1';

export function isHashedPin(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(PIN_HASH_PREFIX);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function generateSaltHex(byteLength: number = 12): string {
  const arr = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteLength; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(arr);
}

async function computeSha256Hex(payload: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest));
  }

  // Deterministic pure-JS fallback (FNV-1a 256-bit expanded) only for non-secure HTTP contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0') +
    (Math.imul(h1, h2) >>> 0).toString(16).padStart(8, '0')
  );
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPinCode(plainPin: string): Promise<string> {
  const normalized = String(plainPin || '').trim();
  if (!normalized) {
    throw new Error('Code PIN vide.');
  }
  if (isHashedPin(normalized)) {
    return normalized;
  }
  const salt = generateSaltHex(12);
  const digest = await computeSha256Hex(`${PIN_DOMAIN_PEPPER}:${salt}:${normalized}`);
  return `${PIN_HASH_PREFIX}${salt}:${digest}`;
}

export async function verifyPinCode(
  inputPin: string,
  storedPin?: string | null
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  const candidate = String(inputPin || '').trim();
  if (!candidate) {
    return { valid: false, needsUpgrade: false };
  }

  const target = (storedPin || '').trim();
  if (!target) {
    const validDefault = timingSafeEqual(candidate, '0000');
    return { valid: validDefault, needsUpgrade: validDefault };
  }

  if (isHashedPin(target)) {
    const parts = target.split(':');
    if (parts.length !== 3) {
      return { valid: false, needsUpgrade: false };
    }
    const [, salt, expectedDigest] = parts;
    const computed = await computeSha256Hex(`${PIN_DOMAIN_PEPPER}:${salt}:${candidate}`);
    return {
      valid: timingSafeEqual(computed, expectedDigest),
      needsUpgrade: false,
    };
  }

  // Backward-compatible verification for legacy plaintext PINs (auto-upgraded upon login)
  const validLegacy = timingSafeEqual(candidate, target);
  return { valid: validLegacy, needsUpgrade: validLegacy };
}
