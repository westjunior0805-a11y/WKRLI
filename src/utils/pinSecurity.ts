/**
 * Hardened PBKDF2-HMAC-SHA256 PIN hashing & backward-compatible verification helper.
 *
 * Stored formats:
 * - Current (strong): `pbkdf2:<iterations>:<hex-salt>:<hex-digest>` (WebCrypto PBKDF2, 100,000 iterations)
 * - Legacy (auto-upgraded on login): `sha256:<hex-salt>:<hex-digest>` or plaintext
 *
 * Security guarantees:
 * - Empty stored PINs are NEVER accepted (no silent '0000' default bypass).
 * - Non-secure HTTP contexts never spoof a `sha256:` or `pbkdf2:` prefix.
 */

const PBKDF2_PREFIX = 'pbkdf2:';
const PBKDF2_ITERATIONS = 100_000;
const LEGACY_SHA256_PREFIX = 'sha256:';
const PIN_DOMAIN_PEPPER = 'wkrli-equipstock-pin-v1';

export function isHashedPin(value?: string | null): boolean {
  if (typeof value !== 'string') return false;
  return value.startsWith(PBKDF2_PREFIX) || value.startsWith(LEGACY_SHA256_PREFIX);
}

export function isStrongHashedPin(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(PBKDF2_PREFIX);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function generateSaltHex(byteLength: number = 16): string {
  const arr = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    throw new Error('Générateur cryptographique indisponible dans ce navigateur.');
  }
  return bytesToHex(arr);
}

async function computePbkdf2Hex(
  plainPin: string,
  saltHex: string,
  iterations: number = PBKDF2_ITERATIONS
): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle || typeof TextEncoder === 'undefined') {
    throw new Error(
      'WebCrypto (HTTPS) est requis pour sécuriser les codes PIN. Ouvrez l’application en HTTPS.'
    );
  }
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(`${PIN_DOMAIN_PEPPER}:${plainPin}`),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

async function computeLegacySha256Hex(payload: string): Promise<string | null> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest));
  }
  return null;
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
  if (!normalized || normalized.length < 4) {
    throw new Error('Le code PIN doit contenir au moins 4 caractères.');
  }
  if (isStrongHashedPin(normalized)) {
    return normalized;
  }
  const salt = generateSaltHex(16);
  const digest = await computePbkdf2Hex(normalized, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}:${salt}:${digest}`;
}

export async function verifyPinCode(
  inputPin: string,
  storedPin?: string | null
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  const candidate = String(inputPin || '').trim();
  const target = (storedPin || '').trim();
  // Never accept an empty input or an empty stored PIN (no silent '0000' bypass)
  if (!candidate || !target) {
    return { valid: false, needsUpgrade: false };
  }

  // Current PBKDF2 format: pbkdf2:<iterations>:<salt>:<hex>
  if (target.startsWith(PBKDF2_PREFIX)) {
    const parts = target.split(':');
    if (parts.length !== 4) {
      return { valid: false, needsUpgrade: false };
    }
    const iterations = parseInt(parts[1], 10);
    const salt = parts[2];
    const expectedDigest = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10_000 || !salt || !expectedDigest) {
      return { valid: false, needsUpgrade: false };
    }
    try {
      const computed = await computePbkdf2Hex(candidate, salt, iterations);
      const valid = timingSafeEqual(computed, expectedDigest);
      return {
        valid,
        needsUpgrade: valid && iterations < PBKDF2_ITERATIONS,
      };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }

  // Legacy single-round SHA-256 format: sha256:<salt>:<hex> (auto-upgraded to PBKDF2 on login)
  if (target.startsWith(LEGACY_SHA256_PREFIX)) {
    const parts = target.split(':');
    if (parts.length !== 3) {
      return { valid: false, needsUpgrade: false };
    }
    const [, salt, expectedDigest] = parts;
    const computed = await computeLegacySha256Hex(`${PIN_DOMAIN_PEPPER}:${salt}:${candidate}`);
    if (!computed) {
      return { valid: false, needsUpgrade: false };
    }
    const valid = timingSafeEqual(computed, expectedDigest);
    return {
      valid,
      needsUpgrade: valid,
    };
  }

  // Legacy plaintext PIN (auto-upgraded to PBKDF2 on login)
  const validLegacy = timingSafeEqual(candidate, target);
  return { valid: validLegacy, needsUpgrade: validLegacy };
}
