#!/usr/bin/env bash
# Starts n8n + the sink, imports the workflow and publishes (activates) it.
# Usage:  scripts/up.sh            real Claude (needs ANTHROPIC_API_KEY)
#         scripts/up.sh --fake     fake Messages API in the sink ($0, for CI)
set -euo pipefail
# Stop Git Bash on Windows from rewriting /workflows into a Windows path.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

# tr strips Windows line endings, which would otherwise end up in the key.
if [[ -f .env ]]; then set -a; . <(tr -d '\r' < .env); set +a; fi

if [[ "${1:-}" == "--fake" ]]; then
  export ANTHROPIC_BASE_URL="http://sink:8080" ANTHROPIC_API_KEY="fake" REPLY_DETAIL="full"
elif [[ -z "${ANTHROPIC_API_KEY:-}" ]]; then
  echo "ANTHROPIC_API_KEY is not set (use --fake to run without it)" >&2
  exit 1
fi

node scripts/build-workflow.mjs --check
docker compose up -d --wait
docker compose exec -T n8n n8n import:workflow --input=/workflows/lead-triage.json
docker compose exec -T n8n n8n publish:workflow --id=LeadTriage000001
# Published workflows load at startup.
docker compose restart n8n
docker compose up -d --wait

for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://localhost:${N8N_PORT:-5679}/webhook/lead \
    -H 'content-type: application/json' -d '{}' || true)
  [[ "$code" == "422" ]] && { echo "Workflow is live at http://localhost:${N8N_PORT:-5679}/webhook/lead"; exit 0; }
  sleep 1
done
echo "Webhook did not come up (last HTTP status: $code)" >&2
docker compose logs n8n | tail -40 >&2
exit 1
