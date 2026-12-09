import { Router } from "express";
import { guideFor } from "../lib/userGuide";

// In-app User Guide: only the topics this user can use (their verticals, desks and role). No Administration topics.
const router = Router();
router.get("/", async (req, res) => {
  try { res.json(await guideFor(req.user)); } catch (e: any) { res.status(500).json({ error: e.message }); }
});
export default router;
