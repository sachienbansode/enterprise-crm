import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

// Return SQL DATE columns as plain "YYYY-MM-DD" strings. Parsing them into JS Dates shifted
// them to the previous day for IST users (midnight IST = 18:30 UTC the day before).
pg.types.setTypeParser(1082, (v: string) => v);

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// No request waits forever: a free connection within 15 s or an error; a transaction left idle is closed by the database after 60 s
// (an idle-in-transaction session holds locks that make every other query queue behind it).
// Seen on UAT (18 Dec): the API answered /healthz but every DB call hung, while the database showed the pool's 10 connections
// idle and nothing locked — the app was waiting on connections that had gone dead. So: TCP keep-alive, idle connections recycled
// after 30 s, and any single query gives up after 60 s (the broken connection is then thrown away and a fresh one opened).
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 30000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  query_timeout: 60000,
  options: "-c idle_in_transaction_session_timeout=60000",
});
pool.on("error", (e) => console.error("[db] idle connection error:", e.message));
export const db = drizzle(pool, { schema });

export * from "./schema";
