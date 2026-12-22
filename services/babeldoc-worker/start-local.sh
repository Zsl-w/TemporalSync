#!/usr/bin/env bash
# Local dev launcher: loads the repo-root .env (DEEPSEEK_API_KEY, HIFI_WORKER_SECRET),
# then an optional worker-local .env, and serves on 0.0.0.0:8765 so a tablet on the LAN can reach it.
set -euo pipefail
cd "$(dirname "$0")"
set -a
[ -f ../../.env ] && . ../../.env
[ -f ./.env ] && . ./.env
set +a
: "${HIFI_ALLOWED_ORIGINS:=http://localhost:3000,http://127.0.0.1:3000}"
export HIFI_ALLOWED_ORIGINS
exec .venv/bin/uvicorn app:app --host "${HIFI_HOST:-0.0.0.0}" --port "${HIFI_PORT:-8765}"
