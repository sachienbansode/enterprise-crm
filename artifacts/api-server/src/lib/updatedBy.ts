// "Last updated by" for lists: the newest of — audit log entries, notes added, and (opportunities) desk events — falling back to who created it.
export function lastEditorSql(alias: string, opts: { leadEvents?: boolean; createdBy?: string } = {}): string {
  const parts = [
    `SELECT a.user_name AS n, a.created_at AS t FROM audit_logs a WHERE a.entity_id = ${alias}.id AND a.user_name IS NOT NULL AND a.user_name <> 'System' AND NOT (a.action ILIKE ANY (ARRAY['export','login%','logout%','otp%']))`,
    `SELECT rn.created_by_name, rn.created_at FROM record_notes rn WHERE rn.entity_id = ${alias}.id AND NOT rn.migrated`,
    ...(opts.leadEvents ? [`SELECT e.by_name, e.at FROM lead_events e WHERE e.lead_id = ${alias}.id AND e.by_name IS NOT NULL`] : []),
  ];
  return `COALESCE((SELECT x.n FROM (${parts.join(" UNION ALL ")}) x ORDER BY x.t DESC LIMIT 1), ${opts.createdBy || "NULL"})`;
}
