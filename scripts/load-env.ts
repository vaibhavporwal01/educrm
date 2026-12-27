// Loads env files for scripts. Values already in the environment win.
// EDUCRM_LOCAL=1 reads .env.development.local first (the Docker Postgres).
import fs from "node:fs";
const files = process.env.EDUCRM_LOCAL === "1" ? [".env.development.local", ".env.local", ".env"] : [".env.local", ".env"];
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, k, raw] = m;
    const v = raw.replace(/^["']|["']$/g, "");
    if (process.env[k] === undefined || process.env[k] === "") process.env[k] = v;
  }
}
