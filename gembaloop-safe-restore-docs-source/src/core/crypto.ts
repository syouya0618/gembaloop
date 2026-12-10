/** Isomorphic crypto helpers (WebCrypto; works in Node >= 20 and browsers). */
const enc = new TextEncoder();
const dec = new TextDecoder();

const toHex = (buf: ArrayBuffer): string => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(input: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const data = typeof input === 'string' ? enc.encode(input) : input;
  return toHex(await crypto.subtle.digest('SHA-256', data));
}

/** 256-bit random token, URL safe. Shown once; only its SHA-256 is stored. */
export function randomToken(prefix = ''): string {
  return prefix + b64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Short human-typable code (no ambiguous characters). */
export function randomCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export const uuid = (): string => crypto.randomUUID();

/** Constant-time comparison of two equal-purpose strings (hex digests). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export interface SecretBox {
  encrypt(plain: string): Promise<string>;
  decrypt(boxed: string): Promise<string>;
}

/** AES-256-GCM box. `keyMaterial` is any high-entropy secret (>= 32 chars); it is hashed to derive the key. */
export function createSecretBox(keyMaterial: string): SecretBox {
  if (keyMaterial.length < 32) throw new Error('Secret key material must be at least 32 characters');
  const keyP = crypto.subtle
    .digest('SHA-256', enc.encode(`gemba-loop/secret-box/v1:${keyMaterial}`))
    .then((raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
  return {
    async encrypt(plain) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyP, enc.encode(plain)));
      return `v1.${b64url(iv)}.${b64url(ct)}`;
    },
    async decrypt(boxed) {
      const [v, iv, ct] = boxed.split('.');
      if (v !== 'v1' || !iv || !ct) throw new Error('Unsupported secret format');
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(iv) }, await keyP, fromB64url(ct));
      return dec.decode(pt);
    },
  };
}
