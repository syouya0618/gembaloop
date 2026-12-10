// Applies pending migrations as the schema owner, then exits.
// The app also migrates on start-up (GL_MIGRATE_ON_START=1, default); use this for controlled roll-outs.
//   MIGRATION_DATABASE_URL=postgres://owner:…@host/db pnpm db:migrate
import { migrate, MIGRATIONS } from '../src/core/schema/migrate';
import { createPgDb } from '../src/server/pg-db';

const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Set MIGRATION_DATABASE_URL (or DATABASE_URL).');
  process.exit(2);
}
const db = createPgDb({ appUrl: url, ownerUrl: url, max: 1 });
try {
  const ran = await db.owner((q) => migrate(q));
  console.log(ran.length === 0 ? `Up to date (${MIGRATIONS.length} migration(s) applied earlier).` : `Applied: ${ran.join(', ')}`);
} finally {
  await db.close();
}
