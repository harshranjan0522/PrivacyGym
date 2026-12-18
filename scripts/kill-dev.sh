#!/usr/bin/env bash
# Stop any PrivacyGym dev servers: whatever listens on the dev ports
# (current 8000/3000 and the old 8077/3077), plus leftover next dev / concurrently runs.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
pids=""
for port in 8000 3000 8077 3077; do
  pids="$pids $(lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null)"
done
pids="$pids $(pgrep -f "$ROOT/.*(next dev|concurrently|uvicorn)" 2>/dev/null)"
pids="$(echo $pids | tr ' ' '\n' | grep -v '^$' | sort -u | tr '\n' ' ')"
if [ -z "$pids" ]; then
  echo "Nothing running on 8000/3000/8077/3077."
  exit 0
fi
echo "Stopping: $pids"
kill $pids 2>/dev/null
sleep 1
left=""
for p in $pids; do kill -0 "$p" 2>/dev/null && left="$left $p"; done
[ -n "$left" ] && { echo "Force-stopping:$left"; kill -9 $left 2>/dev/null; }
echo "Done."
