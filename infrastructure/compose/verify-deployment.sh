#!/usr/bin/env bash
# Sourced after the container swap, before recording a verified deployment.
verify_public_endpoint() {
  local url="$1"
  local attempts=5

  for attempt in $(seq 1 "$attempts"); do
    if curl -fsS --connect-timeout 5 --max-time 15 -o /dev/null "$url"; then
      echo "    OK $url (attempt $attempt/$attempts)"
      return 0
    fi
    if [ "$attempt" -lt "$attempts" ]; then
      echo "    not ready $url (attempt $attempt/$attempts); retrying in 3s" >&2
      sleep 3
    fi
  done

  echo "    FAILED $url after $attempts attempts" >&2
  return 1
}

echo "==> Verifying public endpoints through the edge proxy"
for url in \
  https://api.nessie.works/api/health \
  https://nessie.works/login \
  https://nessie.works/; do
  verify_public_endpoint "$url"
done

# Memory is a capability nobody notices failing: an agent that cannot reach its
# memory service still answers, it just learns and recalls nothing. So the
# deploy asks, as Nessie itself and for no person, whether the two services are
# paired (docs/standards/agent-memories.md → "The pairing check"). A broken
# pairing is something a deploy can cause, and fails it. A memory service that
# does not answer is not this deploy's doing and heals without one: it is
# reported and the deploy stands.
verify_memory_pairing() {
  local check="packages/memory/dist/remember/pairing-check-cli.js"
  if ! $COMPOSE exec -T nessie-worker test -f "$check"; then
    echo "    this tree predates the memory pairing check; nothing to verify"
    return 0
  fi
  local status=0
  $COMPOSE exec -T nessie-worker node "$check" || status=$?
  case "$status" in
    0) return 0 ;;
    2)
      echo "::warning::The memory service did not answer the pairing check. Agents recall and learn nothing until it does; nothing in this deploy caused it."
      return 0 ;;
    *)
      echo "    FAILED the memory service is not paired with this Nessie" >&2
      return 1 ;;
  esac
}

echo "==> Verifying the memory service pairing"
verify_memory_pairing
