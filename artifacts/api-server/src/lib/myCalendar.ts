// The signed-in user's own calendar for NIYTRI Intelligence: Outlook / Teams events (Microsoft Graph calendarView, the
// same source as My Calendar) plus CRM meetings they organise or attend (recorded / scheduled from the CRM).
// Loaded per question into a temp table "my_calendar" — 7 days back to 30 days ahead, cached 2 minutes per user.
import { query } from "./db";
import { getGraphToken } from "../routes/teams";

export type CalRow = { subject: string | null; start_at: string | null; end_at: string | null; organizer: string | null; attendees: string | null;
  location: string | null; is_online: boolean; join_url: string | null; source: string; status: string | null; client_name: string | null; is_cancelled: boolean };
const cache = new Map<string, { at: number; rows: CalRow[] }>();

export async function myCalendar(userId?: string | null): Promise<CalRow[]> {
  if (!userId) return [];
  const hit = cache.get(userId); if (hit && Date.now() - hit.at < 120_000) return hit.rows;
  const u = (await query("SELECT email FROM users WHERE id=$1", [userId]).catch(() => ({ rows: [] as any[] }))).rows[0];
  const rows: CalRow[] = [];
  const from = new Date(Date.now() - 7 * 864e5), to = new Date(Date.now() + 30 * 864e5);
  // 1. Outlook / Teams calendar
  try {
    const token = u?.email ? await getGraphToken() : null;
    if (token) {
      const p = new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: "100", $orderby: "start/dateTime asc",
        $select: "subject,start,end,organizer,attendees,isOnlineMeeting,onlineMeeting,location,isCancelled" });
      const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(u.email)}/calendarView?${p}`,
        { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="UTC"' }, signal: AbortSignal.timeout(6000) });
      if (r.ok) for (const e of ((await r.json()) as any).value || []) rows.push({
        subject: e.subject || null, start_at: e.start?.dateTime ? e.start.dateTime.replace(/(\.\d+)?$/, "Z") : null, end_at: e.end?.dateTime ? e.end.dateTime.replace(/(\.\d+)?$/, "Z") : null,
        organizer: e.organizer?.emailAddress?.name || e.organizer?.emailAddress?.address || null,
        attendees: (e.attendees || []).map((a: any) => a.emailAddress?.name || a.emailAddress?.address).filter(Boolean).join(", ") || null,
        location: e.location?.displayName || null, is_online: !!e.isOnlineMeeting, join_url: e.onlineMeeting?.joinUrl || null,
        source: e.isOnlineMeeting ? "Teams" : "Outlook", status: e.isCancelled ? "Cancelled" : "Scheduled", client_name: null, is_cancelled: !!e.isCancelled });
    }
  } catch { /* calendar not reachable — CRM meetings still listed */ }
  // 2. CRM meetings (not already in the Outlook list)
  const m = await query(
    `SELECT m.title, m.start_at, m.end_at, m.organizer_name, m.join_url, m.source, m.status, m.graph_event_id, c.name AS client_name,
            (SELECT string_agg(a->>'name', ', ') FROM jsonb_array_elements(COALESCE(m.attendees,'[]')) a) AS attendees
       FROM meetings m LEFT JOIN clients c ON c.id = m.client_id
      WHERE (m.organizer_id = $1 OR m.created_by = $1 OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(m.attendees,'[]')) a WHERE a->>'id' = $1::text))
        AND COALESCE(m.start_at, m.created_at) BETWEEN $2 AND $3
      ORDER BY m.start_at LIMIT 100`, [userId, from, to]).catch(() => ({ rows: [] as any[] }));
  const seen = new Set(rows.map(r => `${(r.subject || "").toLowerCase()}|${String(r.start_at).slice(0, 16)}`));
  for (const x of m.rows) {
    const start = x.start_at ? new Date(x.start_at).toISOString() : null;
    if (seen.has(`${(x.title || "").toLowerCase()}|${String(start).slice(0, 16)}`)) {   // same event: add the CRM client name
      const r = rows.find(r => `${(r.subject || "").toLowerCase()}|${String(r.start_at).slice(0, 16)}` === `${(x.title || "").toLowerCase()}|${String(start).slice(0, 16)}`);
      if (r && x.client_name) r.client_name = x.client_name; continue;
    }
    rows.push({ subject: x.title, start_at: start, end_at: x.end_at ? new Date(x.end_at).toISOString() : null, organizer: x.organizer_name, attendees: x.attendees,
      location: null, is_online: x.source === "teams", join_url: x.join_url, source: x.source === "teams" ? "Teams (CRM)" : "CRM recording", status: x.status, client_name: x.client_name, is_cancelled: false });
  }
  cache.set(userId, { at: Date.now(), rows });
  return rows;
}
