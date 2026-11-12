#!/usr/bin/env bash
# Trusted workflow policy, staged separately from the candidate. One lock covers
# the second live-state check, active source sync, configuration and promotion.
set -euo pipefail
policy="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$policy/deployment-lock.sh"
source "$policy/deployment-state.sh"
acquire_deployment_lock
stage="$1"
mode="$2"
expected="$3"
revision="$4"
source_revision="$5"
image_repo="$6"
release=/srv/nessie
[[ "$mode" = automatic || "$mode" = manual ]] || { echo 'Invalid deployment mode' >&2; exit 1; }
[[ "$revision" =~ ^[0-9a-f]{40}$ && "$source_revision" =~ ^[0-9a-f]{40}$ ]] || exit 1
[[ "$image_repo" =~ ^ghcr.io/[a-z0-9_-]+/nessie$ ]] || exit 1
if [ "$mode" = automatic ]; then
  current="$(read_live_deployment)"
  [[ "$expected" =~ ^[0-9a-f]{40}$ && "$current" = "v1 $expected "* && "$revision" != "$expected" ]] \
    || { echo 'Live deployment changed since the gate; refusing activation' >&2; exit 1; }
fi
[[ "$(cat "$stage/source/.deployment-revision")" = "$revision" ]] || exit 1
[[ "$(cat "$stage/source/infrastructure/compose/deployment-lock-protocol")" = 1 ]] \
  || { echo 'Candidate lacks the supported deployment lock protocol' >&2; exit 1; }
bash "$DEPLOYMENT_STATE/credential-authority-guard-v2.sh" check-source \
  < "$stage/source/infrastructure/compose/deployment-compatibility"
# No source or credential mutation precedes this durable crash barrier.
begin_deployment
rsync -a --checksum --delete --exclude '.git' --exclude '.env' --exclude '.env.*' \
  --exclude '.deployment-revision' "$stage/source/" "$release/"
registry_directory="$(mktemp -d "$DEPLOYMENT_STATE/registry.XXXXXX")"
trap 'rm -rf -- "$registry_directory"' EXIT
export DOCKER_CONFIG="$registry_directory"
node "$policy/deployment-credentials.mjs" install "$release"
export NESSIE_IMAGE_REPO="$image_repo" NESSIE_IMAGE_TAG="$revision"
export NESSIE_DEPLOY_SOURCE_SHA="$source_revision"
bash "$release/infrastructure/compose/redeploy.sh"
# Older lock-aware candidates may not write the record themselves.
complete_deployment "$revision" "$source_revision"
