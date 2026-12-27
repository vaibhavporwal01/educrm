import "server-only";
import postgres from "postgres";
import { env } from "./env";

const g = globalThis as unknown as { __sql?: postgres.Sql };

export function db(): postgres.Sql {
  if (!g.__sql) {
    g.__sql = postgres(env.databaseUrl(), { prepare: false, max: 5, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} });
  }
  return g.__sql;
}
