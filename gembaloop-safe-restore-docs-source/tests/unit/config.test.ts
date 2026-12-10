import { describe, expect, it } from 'vitest';
import { parseConfig } from '@/server/config';

const SECRET = 's'.repeat(40);
const DB = 'postgres://gemba_app@db:5432/gemba';

describe('server configuration', () => {
  it('treats empty variables as unset (Docker Compose passes VAR= for every ${VAR:-} placeholder)', () => {
    // This is exactly what the default docker-compose.yml + an untouched env file produce.
    const c = parseConfig({ NODE_ENV: 'production', DATABASE_URL: DB, MIGRATION_DATABASE_URL: DB, GL_SECRET_KEY: SECRET, GL_PUBLIC_ORIGIN: '', GL_TRUST_PROXY: '0', GL_INTEGRATION_ORIGINS: '', GL_INTEGRATION_PRIVATE_HOSTS: '', GL_SETUP_CODE: '' });
    expect(c.GL_SETUP_CODE).toBeUndefined();
    expect(c.publicOrigin).toBe('http://localhost:3000');
    expect(c.GL_INTEGRATION_ORIGINS).toEqual([]);
    expect(c.GL_TRUST_PROXY).toBe(false);
    expect(c.db).toBe('postgres');
  });

  it('still validates values that are present', () => {
    expect(() => parseConfig({ NODE_ENV: 'production', DATABASE_URL: DB, GL_SECRET_KEY: SECRET, GL_SETUP_CODE: 'short' })).toThrow();
    expect(parseConfig({ NODE_ENV: 'production', DATABASE_URL: DB, GL_SECRET_KEY: SECRET, GL_SETUP_CODE: 'LONG-ENOUGH-1' }).GL_SETUP_CODE).toBe('LONG-ENOUGH-1');
    expect(() => parseConfig({ GL_DB: 'sqlite' })).toThrow();
  });

  it('fails closed in production: PostgreSQL needs a real secret and a connection string', () => {
    expect(() => parseConfig({ NODE_ENV: 'production', DATABASE_URL: DB })).toThrow(/GL_SECRET_KEY/);
    expect(() => parseConfig({ NODE_ENV: 'production', DATABASE_URL: DB, GL_SECRET_KEY: 'too-short' })).toThrow(/GL_SECRET_KEY/);
    expect(() => parseConfig({ NODE_ENV: 'production', GL_SECRET_KEY: SECRET })).toThrow(/DATABASE_URL/);
    expect(parseConfig({ NODE_ENV: 'production', DATABASE_URL: DB, GL_SECRET_KEY: SECRET }).secretKey).toBe(SECRET);
  });

  it('the embedded evaluation database starts without any configuration', () => {
    const c = parseConfig({ NODE_ENV: 'production', GL_DB: 'pglite' });
    expect(c.db).toBe('pglite');
    expect(c.secretKey.length).toBeGreaterThanOrEqual(32);
    expect(parseConfig({ NODE_ENV: 'development' }).db).toBe('pglite');
  });

  it('parses lists and normalises the public origin', () => {
    const c = parseConfig({ GL_INTEGRATION_ORIGINS: ' https://a.example.test , https://b.example.test ,', GL_PUBLIC_ORIGIN: 'https://gemba.example.test/', GL_TRUST_PROXY: 'true' });
    expect(c.GL_INTEGRATION_ORIGINS).toEqual(['https://a.example.test', 'https://b.example.test']);
    expect(c.publicOrigin).toBe('https://gemba.example.test');
    expect(c.GL_TRUST_PROXY).toBe(true);
  });
});
