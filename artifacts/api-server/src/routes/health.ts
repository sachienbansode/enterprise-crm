import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { APP_INFO } from "../lib/version";
import { pool } from "../lib/db";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.set("Cache-Control", "no-store");
  res.json({ ...data, ...APP_INFO });
});

// /healthz/db — also checks that the database answers (3 s); 503 if not. For monitoring / after a deploy.
router.get("/healthz/db", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  const t0 = Date.now();
  try {
    await Promise.race([pool.query("SELECT 1"), new Promise((_, bad) => setTimeout(() => bad(new Error("no answer in 3 s")), 3000))]);
    res.json({ status: "ok", db: "ok", ms: Date.now() - t0, pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }, ...APP_INFO });
  } catch (e: any) {
    res.status(503).json({ status: "degraded", db: e.message, pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }, ...APP_INFO });
  }
});

export default router;
