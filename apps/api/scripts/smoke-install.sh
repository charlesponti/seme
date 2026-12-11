#!/usr/bin/env bash
# Pack the tarball, install it somewhere clean, then save + recall one memory.
# Uses an isolated data dir and port, never the real store.
set -euo pipefail

cd "$(dirname "$0")/.."
WORK="$(mktemp -d)"
trap 'kill "${PID:-}" 2>/dev/null || true; rm -rf "$WORK"' EXIT
PORT="${SMOKE_PORT:-3917}"

TARBALL="$(npm pack --silent --pack-destination "$WORK" | tail -1)"
mkdir "$WORK/app" && cd "$WORK/app"
npm init -y >/dev/null
npm install --silent "$WORK/$TARBALL"

export SEME_STORAGE_DIR="$WORK/data" PORT="$PORT"
unset SEME_API_KEY OPENROUTER_API_KEY
mkdir -p "$SEME_STORAGE_DIR"
echo '{"apiKey":"smoke-key","embedProvider":"none"}' > "$SEME_STORAGE_DIR/config.json"

./node_modules/.bin/seme doctor
./node_modules/.bin/seme start >"$WORK/server.log" 2>&1 &
PID=$!
for _ in $(seq 1 30); do curl -sf "localhost:$PORT/health" >/dev/null && break; sleep 0.5; done

auth=(-H "Authorization: Bearer smoke-key" -H "content-type: application/json")
curl -sf -o /dev/null "localhost:$PORT/" || { echo "dashboard not served"; exit 1; }
curl -sf -X POST "localhost:$PORT/api/memory/remember" "${auth[@]}" \
  -d '{"session_id":"smoke","content":"Charlie likes oat milk lattes","subject":"Charlie","predicate":"likes","value_text":"oat milk lattes"}' >/dev/null
curl -sf -X POST "localhost:$PORT/api/search" "${auth[@]}" -d '{"query":"oat milk","session_id":"smoke"}' \
  | grep -q "oat milk lattes" || { echo "recall failed"; exit 1; }
echo "smoke ok"
