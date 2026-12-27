// Tests always use the local Docker Postgres, never the live database. DATABASE_URL from .env files is ignored here.
process.env.EDUCRM_LOCAL = "1";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://postgres:localdev@localhost:54329/educrm";
if (/neon\.tech/i.test(process.env.DATABASE_URL)) {
  throw new Error("Refusing to run tests against a neon.tech database. Tests use the local Docker Postgres (TEST_DATABASE_URL).");
}
await import("../scripts/load-env");
export {};
