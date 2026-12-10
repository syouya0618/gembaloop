import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

/**
 * scrypt parameters (ADR 0004). N=2^15 ≈ 43 ms per hash on an Apple-silicon laptop. OWASP recommends N=2^17;
 * increasing N here is safe at any time because every stored hash records its own parameters.
 */
const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
const MAX_MEM = 64 * 1024 * 1024;

function scryptAsync(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, { N: n, r, p, maxmem: MAX_MEM }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize("NFKC"), salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nText, rText, pText, saltText, keyText] = parts as [string, string, string, string, string, string];
  const n = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (![n, r, p].every((v) => Number.isInteger(v) && v > 0) || n > 2 ** 20) return false;
  const expected = Buffer.from(keyText, "base64url");
  const actual = await scryptAsync(password.normalize("NFKC"), Buffer.from(saltText, "base64url"), n, r, p);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** A hash that is verified when the login id does not exist, so timing does not reveal valid ids. */
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  return dummyHash;
}

/** 256-bit random token, URL safe. Only its SHA-256 hash is stored in the database. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function tokenHash(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** One-time setup code such as "7KQ2M-X9D4P" (50 bits). */
export function newSetupCode(): string {
  let code = "";
  for (let i = 0; i < 10; i += 1) code += CROCKFORD[randomInt(CROCKFORD.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/** Normalises user input (lower case, spaces, dashes, look-alike letters) before hashing. */
export function normalizeSetupCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

export function setupCodeHash(input: string): Buffer {
  return createHash("sha256").update(normalizeSetupCode(input), "utf8").digest();
}
