#!/bin/bash
# Apply DB scripts to the CRM database using settings from /etc/niytri-crm.env
# (DATABASE_URL + PGPASSWORD — password never appears on the command line).
#
#   bash scripts/db-migrate.sh                       # schema sync (safe to re-run)
#   bash scripts/db-migrate.sh db/05-refresh-lead-dates.sql   # run a specific script
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=/etc/niytri-crm.env
if [ -z "${DATABASE_URL:-}" ]; then
  set -a; source <(sudo cat "$ENV_FILE"); set +a
fi

FILES=("$@")
[ ${#FILES[@]} -eq 0 ] && FILES=(db/04-schema-sync.sql)

# Never freeze the live app: if a table is busy, give up the lock after 10 s (and retry) instead of queueing every app query behind us.
export PGOPTIONS="-c lock_timeout=10s -c statement_timeout=10min"
for f in "${FILES[@]}"; do
  echo "→ Applying $f"
  for try in 1 2 3; do
    if psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -1 -f "$f"; then break; fi
    [ "$try" = 3 ] && { echo "✗ $f could not be applied (tables busy or an error above). The app keeps running; the server also applies its schema at start-up."; exit 1; }
    echo "  … busy, retrying in 5 s ($try/3)"; sleep 5
  done
done
echo "→ DB scripts applied."
