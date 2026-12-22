#!/bin/sh
# Runs the whole backend in one small container: Redis, migrations, the API and the worker.
# If any of them stops, the container stops, and Render starts it again.
set -eu

# Memory only. Unfinished work is recovered from Postgres (RECOVER_JOBS_ON_START).
redis-server --bind 127.0.0.1 --port 6379 --save '' --appendonly no \
  --maxmemory 48mb --maxmemory-policy noeviction --loglevel warning &

SET_APP_ROLE_LOGIN=true node api/dist/migrate.js
# The API and worker only ever get the restricted role.
unset DATABASE_OWNER_URL

node --max-old-space-size=112 api/dist/main.js &
api=$!
node --max-old-space-size=112 worker/dist/main.js &
worker=$!

trap 'kill -TERM "$api" "$worker" 2>/dev/null; wait "$api" "$worker"; exit 0' TERM INT
while kill -0 "$api" 2>/dev/null && kill -0 "$worker" 2>/dev/null; do
  sleep 5 &
  wait $!
done
echo 'the API or worker stopped; ending the container' >&2
kill -TERM "$api" "$worker" 2>/dev/null || true
exit 1
