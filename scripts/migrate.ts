import "./load-env";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set. Add it to .env.local."); process.exit(1); }
const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });

async function main() {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
  const files = fs.readdirSync("db").filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) { console.log(`skip ${f}`); continue; }
    const text = fs.readFileSync(path.join("db", f), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${f})`;
    });
    console.log(`applied ${f}`);
  }
  await sql.end();
}
main().catch(async (e) => { console.error("Migration failed:", e.message); await sql.end(); process.exit(1); });
