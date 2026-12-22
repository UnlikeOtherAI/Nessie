#!/usr/bin/env bash
# Local, single-machine installation. See docs/self-hosting.md before deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in node pnpm docker curl; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. See docs/self-hosting.md." >&2; exit 1; }
done
docker compose version >/dev/null
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) throw Error("Use Node.js 22 or 24")'
if [[ ! -f executor/package.json || ! -f vendor/kelpie/package.json ]]; then
  echo "Run git submodule update --init --recursive first." >&2
  exit 1
fi

# Build before starting the database. Never pass runtime secrets to the install.
pnpm install --frozen-lockfile
pnpm prisma:generate
pnpm exec turbo run lint build --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --concurrency=2

umask 077
state="${NESSIE_SELF_HOST_HOME:-$HOME/.nessie/self-host}"
mkdir -p "$state"
# Never regenerate an existing key on restart or after a partial file write.
key() {
  local file="$state/$1"
  if [[ ! -e "$file" ]]; then
    (set -C; node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))' > "$file")
  fi
  local value
  value="$(cat "$file")"
  [[ "$value" =~ ^[0-9a-f]{64}$ ]] || { echo "Restore $file from backup." >&2; exit 1; }
  printf '%s' "$value"
}
NESSIE_LOCAL_DB_PASSWORD="$(key postgres)"
export NESSIE_LOCAL_DB_PASSWORD
compose=(docker compose -f infrastructure/compose/docker-compose.self-host.yml)
"${compose[@]}" up -d --wait postgres
database_address="$("${compose[@]}" port postgres 5432)"
[[ "$database_address" =~ ^127\.0\.0\.1:[0-9]+$ ]] || { echo "Expected a loopback database." >&2; exit 1; }
export DATABASE_URL="postgresql://nessie:${NESSIE_LOCAL_DB_PASSWORD}@${database_address}/nessie"
export NESSIE_DB_URL="$DATABASE_URL"
unset NESSIE_LOCAL_DB_PASSWORD

NESSIE_AUTH_SECRET="$(key auth)"
root_key="$(key encryption)"
export NESSIE_AUTH_SECRET NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=v1
export NESSIE_ENCRYPTION_KEY_RING="{\"v1\":\"$root_key\"}"
export NESSIE_MODE=local NESSIE_STORAGE_PROVIDER=filesystem NESSIE_STORAGE_LOCAL_PATH="$state/files"
export NESSIE_API_HOST=127.0.0.1 NESSIE_API_PORT=5454 NESSIE_ADMIN_PORT=5455
export NESSIE_ADMIN_PUBLIC_URL=http://localhost:5455 NESSIE_API_PUBLIC_URL=http://127.0.0.1:5454

pnpm --filter @nessie/api prisma:migrate:deploy
pnpm --filter @nessie/api sync:apps
pnpm --filter @nessie/api reconcile

# Keep the owner's one-time setup URL out of shared terminals and build logs.
node --import ./api/dist/instrument.js api/dist/index.js >"$state/api.log" 2>&1 &
api=$!
admin=''
cleanup() {
  kill "$api" ${admin:+"$admin"} 2>/dev/null || true
  wait || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
(cd admin && exec node ../node_modules/vite/bin/vite.js preview --host 127.0.0.1 --strictPort) &
admin=$!
for ((attempt=0; attempt<120; attempt++)); do
  if ! kill -0 "$api" 2>/dev/null || ! kill -0 "$admin" 2>/dev/null; then break; fi
  if curl -fs --max-time 2 http://127.0.0.1:5455/api/health/ready | grep -q '"ready":true'; then
    echo "Nessie is ready at http://localhost:5455. For first setup, open the private link in $state/api.log."
    echo "Press Ctrl+C to stop the app."
    while kill -0 "$api" 2>/dev/null && kill -0 "$admin" 2>/dev/null; do sleep 2; done
    break
  fi
  sleep 1
done
echo "Nessie stopped or could not start. Check $state/api.log privately." >&2
exit 1
