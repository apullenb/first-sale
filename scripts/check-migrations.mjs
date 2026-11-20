// Production build guard: fails the deploy when the production database is missing a migration.
// Read-only; mirrors drizzle's migrator (journal `when` vs. the newest applied `created_at`).
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Journal entries drizzle's migrator would still apply.
 * @param {{ tag: string, when: number }[]} entries journal entries
 * @param {(number | string | null)[]} appliedCreatedAt `created_at` of rows in drizzle.__drizzle_migrations
 */
export function findPendingMigrations(entries, appliedCreatedAt) {
  const applied = appliedCreatedAt.filter((v) => v !== null && v !== undefined).map(Number);
  const last = applied.length ? Math.max(...applied) : null;
  const pending = entries.filter((e) => last === null || last < e.when).map((e) => e.tag);
  const known = new Set(entries.map((e) => e.when));
  const unknown = applied.filter((v) => !known.has(v));
  return { pending, unknown };
}

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (process.env.VERCEL_ENV !== "production" || !url) {
    console.log("check-migrations: skipped (not a Vercel production build with a database URL).");
    return 0;
  }

  const journalPath = fileURLToPath(new URL("../drizzle/meta/_journal.json", import.meta.url));
  const { entries } = JSON.parse(readFileSync(journalPath, "utf8"));

  const { default: pg } = await import("pg");
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: CONNECT_TIMEOUT_MS,
  });
  let rows;
  try {
    await client.connect();
    const exists = await client.query("select to_regclass('drizzle.__drizzle_migrations') as t");
    rows = exists.rows[0]?.t ? (await client.query("select created_at from drizzle.__drizzle_migrations")).rows : [];
  } catch (err) {
    console.warn(`check-migrations: WARNING could not read the production database (${err?.message ?? err}); not blocking the deploy.`);
    return 0;
  } finally {
    await client.end().catch(() => {});
  }

  const { pending, unknown } = findPendingMigrations(entries, rows.map((r) => r.created_at));
  if (unknown.length) {
    console.warn(`check-migrations: WARNING ${unknown.length} applied migration(s) not in drizzle/meta/_journal.json.`);
  }
  if (pending.length) {
    console.error(`check-migrations: production database is missing ${pending.length} migration(s):`);
    for (const tag of pending) console.error(`  - ${tag}`);
    console.error("Apply them with `npm run db:migrate:prod`, then deploy again.");
    return 1;
  }
  console.log(`check-migrations: production database is up to date (${entries.length} migrations).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main());
}
