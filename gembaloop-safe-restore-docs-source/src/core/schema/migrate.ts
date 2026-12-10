import type { OwnerQueryable } from '../db';
import { sha256Hex } from '../crypto';
import { sql001 } from './001_init';
import { sql002 } from './002_peer_bound_tokens';
import { sql003 } from './003_connection_epoch';

export interface Migration {
  id: string;
  sql: string;
}

/** Ordered, forward-only. Never edit an applied entry; append a new one. */
export const MIGRATIONS: Migration[] = [{ id: '001_init', sql: sql001 }, { id: '002_peer_bound_tokens', sql: sql002 }, { id: '003_connection_epoch', sql: sql003 }];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(q: OwnerQueryable, migrations: Migration[] = MIGRATIONS): Promise<string[]> {
  await q.exec(
    `create table if not exists public.gl_migrations (id text primary key, checksum text not null, applied_at timestamptz not null default now())`,
  );
  const applied = new Map((await q.query<{ id: string; checksum: string }>(`select id, checksum from public.gl_migrations`)).map((r) => [r.id, r.checksum]));
  const ran: string[] = [];
  for (const m of migrations) {
    const checksum = await sha256Hex(m.sql);
    const prev = applied.get(m.id);
    if (prev !== undefined) {
      if (prev !== checksum) throw new Error(`Migration ${m.id} was modified after it was applied (checksum mismatch). Applied migrations are immutable.`);
      continue;
    }
    await q.exec(m.sql);
    await q.query(`insert into public.gl_migrations (id, checksum) values ($1, $2)`, [m.id, checksum]);
    ran.push(m.id);
  }
  return ran;
}
