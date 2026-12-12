#!/usr/bin/env bash

# Source after the image has passed the deployment compatibility gate. Copy the
# image's own revision, including an identical-tree branch promotion's source
# SHA. Never infer it from the tag, release checkout or an inherited value.
resolve_runtime_source_revision() {
  local image="$1" revision
  revision="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")" \
    || return 1
  if [[ "$revision" =~ ^[a-f0-9]{40}$ ]]; then
    printf '%s' "$revision"
  fi
}
