#!/usr/bin/env bash
# The Actions cache every CI slot shares: installed dependencies, Turbo's task
# outputs, image layers and recorded test passes.
set -euo pipefail
cd /srv/forgejo/nessie-pr-runner
runner_image=data.forgejo.org/forgejo/runner@sha256:89b58bbed7d829a0a9f50044440c6d7139df656fdb0e47767c1d7b46e48da3ac
cache=/var/cache/nessie-forgejo/shared
limit_kb=$((200 * 1024 * 1024))

docker rm -f nessie-ci-cache >/dev/null 2>&1 || true
docker network inspect nessie-ci >/dev/null 2>&1 || docker network create nessie-ci >/dev/null
install -d -m 0700 "$cache"
# Past this size the cache is dropped whole and the next jobs refill it
# (nessie-ci-cache-limit.timer restarts this service when that is due).
if (( $(du -sk "$cache" | cut -f1) > limit_kb )); then
  find "$cache" -mindepth 1 -delete
fi
exec docker run --rm --name nessie-ci-cache --network nessie-ci --user 0 \
  -v "$cache:/cache" -v "$PWD/cache-secret:/settings/cache-secret:ro" \
  --entrypoint sh "$runner_image" \
  -c 'exec forgejo-runner cache-server --dir /cache --host nessie-ci-cache --port 8088 --secret "$(cat /settings/cache-secret)"'
