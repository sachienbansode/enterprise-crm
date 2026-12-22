import { Router } from "express";
import { partyView } from "../lib/parties";
import { query } from "../lib/db";

// One identity, a relationship per business — what this user may see of a party across the group.
export const partiesRouter = Router();
const UUID = /^[0-9a-f-]{36}$/i;
partiesRouter.get("/investor/:iid", async (req, res) => {
  if (!UUID.test(req.params.iid)) return res.status(400).json({ error: "Invalid id" });
  const r = (await query("SELECT client_id FROM investors WHERE id=$1", [req.params.iid])).rows[0];
  res.json({ client_id: r?.client_id || null });
});
partiesRouter.get("/:id", async (req, res) => {
  if (!UUID.test(req.params.id)) return res.status(400).json({ error: "Invalid id" });
  try {
    const v = await partyView(req.params.id);
    if (!v || (v as any).hidden) return res.status(404).json({ error: "Not found" });
    res.json(v);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
