import { z } from 'zod';

const bool = z
  .enum(['0', '1', 'true', 'false', ''])
  .optional()
  .transform((v) => v === '1' || v === 'true');

const list = z
  .string()
  .optional()
  .transform((v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean));

/**
 * An environment variable that is present but empty means "not set". Docker Compose passes `VAR=` for every
 * `${VAR:-}` placeholder, so without this an untouched optional setting would fail validation and stop the boot.
 */
const optional = <S extends z.ZodType>(inner: S) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner.optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  /** Restricted application connection (role that may `SET ROLE gl_app`). */
  DATABASE_URL: optional(z.string()),
  /** Owner connection for migrations / restore. Defaults to DATABASE_URL. */
  MIGRATION_DATABASE_URL: optional(z.string()),
  /** `postgres` (default) or `pglite` (embedded, single process — development, tests and evaluation only). */
  GL_DB: optional(z.enum(['postgres', 'pglite'])),
  /** High-entropy secret (>= 32 chars) used for CSRF tokens and for encrypting integration tokens at rest. */
  GL_SECRET_KEY: optional(z.string()),
  /** Public origin of this installation, e.g. https://gemba.example.internal */
  GL_PUBLIC_ORIGIN: optional(z.string()),
  GL_DATA_DIR: z.string().default('./data'),
  GL_BLOB_STORE: z.enum(['fs', 'db']).default('fs'),
  /** Origins an admin may connect to (Inventory Hub). Comma separated. */
  GL_INTEGRATION_ORIGINS: list,
  /** Host names allowed to resolve to private addresses (intended LAN peers). Metadata addresses are always refused. */
  GL_INTEGRATION_PRIVATE_HOSTS: list,
  /** Development profile only: allow http:// to loopback peers. */
  GL_ALLOW_LOOPBACK_HTTP: bool,
  /** Fixed first-run setup code. When unset a random code is printed to the server log on first boot. */
  GL_SETUP_CODE: optional(z.string().min(8)),
  /** Trust X-Forwarded-For / X-Forwarded-Proto from a reverse proxy you control. */
  GL_TRUST_PROXY: bool,
  /** Load the synthetic sample data on an empty database (development / E2E only). */
  GL_SEED_SAMPLE: bool,
  GL_MIGRATE_ON_START: z.enum(['0', '1']).default('1'),
});

export type Config = z.infer<typeof schema> & { secretKey: string; publicOrigin: string; db: 'postgres' | 'pglite' };

let cached: Config | null = null;

/** Reads and validates the environment once. Fails closed in production when a required secret is missing. */
export function getConfig(): Config {
  if (cached) return cached;
  cached = parseConfig(process.env);
  return cached;
}

/** Pure parser (exported for tests). */
export function parseConfig(source: Record<string, string | undefined>): Config {
  const env = schema.parse(source);
  const prod = env.NODE_ENV === 'production';
  const db = env.GL_DB ?? (env.DATABASE_URL ? 'postgres' : prod ? 'postgres' : 'pglite');
  if (db === 'postgres' && !env.DATABASE_URL) throw new Error('DATABASE_URL is required (or set GL_DB=pglite for a local evaluation)');
  let secretKey = env.GL_SECRET_KEY ?? '';
  if (secretKey.length < 32) {
    // A real deployment (PostgreSQL) never starts without its own secret. The embedded database is by definition
    // a local evaluation / development mode, where a fixed key only keeps sessions stable across restarts.
    if (prod && db === 'postgres') throw new Error('GL_SECRET_KEY must be set to at least 32 random characters in production');
    secretKey = 'dev-only-insecure-key-do-not-use-in-production-0000';
  }
  if (prod && env.GL_ALLOW_LOOPBACK_HTTP && db === 'postgres') console.warn('[gemba-loop] GL_ALLOW_LOOPBACK_HTTP is a development setting; do not use it for real deployments.');
  return { ...env, secretKey, publicOrigin: (env.GL_PUBLIC_ORIGIN ?? 'http://localhost:3000').replace(/\/+$/, ''), db };
}
